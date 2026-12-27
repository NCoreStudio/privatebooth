// 座席表での選択は管理者画面の一括確保と独立して管理する。
class SeatSelection {
    constructor(app) {
        this.app = app;
        this.layout = document.getElementById('seatLayout');
        this.bar = document.getElementById('rangeBar');
        this.filter = document.createElement('select');
        this.filter.id = 'rangeFilter';
        this.filter.setAttribute('aria-label','編集する予約');
        this.seats = new Set();
        this.box = document.createElement('div');
        this.box.id = 'rangeBox';
        this.box.hidden = true;
        document.body.append(this.box);
        this.setupAdminSelection();
        this.filter.onchange = () => this.edit();
        document.getElementById('rangeEdit').onclick = () => this.edit();
        document.getElementById('rangeAdd').onclick = () => this.openForm();
        document.getElementById('rangeDelete').onclick = () => this.save('delete');
        window.addEventListener('resize', () => this.position());
        window.addEventListener('scroll', () => this.position(), true);
        this.layout.addEventListener('dragstart', e => {
            if (this.pointer || this.seats.size || this.busy) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);
        this.layout.oncontextmenu = e => { if (this.touch || this.pointer?.touch || e.pointerType === 'touch') e.preventDefault(); };
        this.layout.addEventListener('pointermove', e => {
            if (this.mode && !this.pointer && !this.pasteTarget) this.preview(e.target.closest('.seat'));
        });
        this.layout.onpointerleave = () => { if (!this.pasteTarget) this.preview(null); };
        this.layout.parentElement.addEventListener('pointerdown', e => this.start(e));
        window.addEventListener('pointermove', e => this.move(e));
        window.addEventListener('pointerup', e => this.end(e));
        const interrupt = () => {
            if (this.pointer?.active) this.cancel();
            else this.stop();
        };
        window.addEventListener('pointercancel', interrupt);
        window.addEventListener('blur', interrupt);
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && !document.querySelector('dialog[open]')) this.cancel();
            else this.shortcut(e);
        });
        document.addEventListener('pointerdown', e => {
            if (this.seats.size && !e.target.closest('.main, #sidePanel, #editReservationModal')) this.cancel();
        }, true);
    }

    shortcut(e) {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat || e.isComposing ||
            this.busy || this.pointer || this.editing || this.editor || !this.seats.size ||
            e.target.isContentEditable || e.target.closest('input, textarea, select') ||
            document.querySelector('.modal.active, dialog[open], #sidePanel.active')) return;
        const clipboard = this.mode === 'clipboard' || this.mode === 'cut';
        if (['KeyC','KeyX'].includes(e.code) && this.records.length && (!this.mode || clipboard)) {
            e.preventDefault();
            this.pasteTarget = null;
            this.preview(null);
            this.place(e.code === 'KeyX' ? 'cut' : 'clipboard');
        } else if (e.code === 'KeyV' && clipboard) {
            e.preventDefault();
            const tile = this.pasteTarget || this.layout.querySelector('.seat:hover');
            if (!tile) return;
            const map = this.mapping(+tile.dataset.seat);
            if (this.valid(map, this.app.reservations)) this.save(this.mode === 'cut' ? 'move' : 'copy', map);
            else this.preview(tile);
        }
    }

    get tiles() { return [...this.layout.querySelectorAll('.seat')]; }
    get selected() { return this.app.reservations.filter(r => this.seats.has(r.seatNo)); }
    key(r) { return JSON.stringify([r.startMin, r.endMin, r.course || r.name]); }
    get records() {
        return this.selected.filter(r => !this.filter.value || this.key(r) === this.filter.value);
    }

    stop() {
        clearTimeout(this.timer);
        this.pointer = null;
        this.box.hidden = true;
        this.bar.style.visibility = '';
        this.preview(null);
        this.app.updateSeatDraggable();
    }

    cancel() {
        if (this.busy) return;
        if (this.editing) this.app.hideSidePanel();
        else this.clear();
    }

    clear() {
        this.editor?.remove();
        this.editor = null;
        this.seats.clear();
        this.selectionVersion = null;
        this.mode = null;
        this.pasteTarget = null;
        this.touch = false;
        this.editing = false;
        this.stop();
        this.bar.hidden = true;
        document.getElementById('reservationsList').hidden = false;
        document.getElementById('sideSubmitBtn').textContent = '予約登録';
        this.tiles.forEach(t => t.classList.remove('range-selected'));
    }

    click(e, seat) {
        if (this.ignoreClick || this.busy) return;
        if (this.mode === 'clipboard' || this.mode === 'cut') {
            this.pasteTarget = e.currentTarget;
            this.preview(this.pasteTarget);
            return;
        }
        if (this.mode) return this.drop(seat);
        if (e.ctrlKey || e.metaKey || this.touch) {
            if (this.editing) return;
            this.app.hideSidePanel();
            if (this.seats.has(seat)) this.seats.delete(seat);
            else this.seats.add(seat);
            this.sync();
        } else {
            this.cancel();
            if (this.app.reservations.some(r => r.seatNo === seat)) {
                this.app.hideSidePanel();
                this.seats.add(seat);
                this.sync();
            } else this.app.showSidePanel(seat);
        }
    }

    start(e) {
        if (e.button !== 0 || !e.isPrimary || this.busy || this.bar.contains(e.target)) return;
        this.ignoreClick = false;
        const tile = e.target.closest('.seat');
        const seat = Number(tile?.dataset.seat);
        if (this.mode) {
            if (!tile) this.cancel();
            return;
        }
        const touch = e.pointerType === 'touch';
        const add = e.ctrlKey || e.metaKey;
        const group = !add && this.seats.has(seat) && this.records.some(r => r.seatNo === seat);
        if (!touch && !add && tile?.draggable) return; // 既存の単席ドラッグ
        if (touch && (!tile || this.touch) && !group) {
            if (!tile) this.cancel();
            return;
        }
        if (this.editing && tile) return;
        if (!touch) {
            if (document.activeElement.matches('input, textarea, select')) document.activeElement.blur();
            e.preventDefault();
            window.getSelection()?.removeAllRanges();
        }
        if (tile) tile.draggable = false;
        this.pointer = { x: e.clientX, y: e.clientY, seat, touch, group,
            base: add ? [...this.seats] : [] };
        if (touch && !group) this.timer = setTimeout(() => {
            this.app.hideSidePanel();
            this.touch = true;
            this.ignoreClick = true;
            this.seats.add(seat);
            this.sync();
        }, 480);
    }

    move(e) {
        const p = this.pointer;
        if (!p || !e.isPrimary) return;
        const x = e.clientX, y = e.clientY;
        if (!p.active && Math.hypot(x - p.x, y - p.y) < 5) return;
        if (p.touch && !p.group) return this.stop();
        if (!p.active) {
            if (this.editing) return this.cancel();
            this.app.hideSidePanel();
            p.active = true;
            this.ignoreClick = true;
            if (p.group) this.place('move', p.seat);
            else this.bar.style.visibility = 'hidden';
        }
        if (p.group) return this.preview(document.elementFromPoint(x,y)?.closest('.seat'));
        const intersects = this.drawBox(p,x,y);
        this.seats = new Set(p.base);
        for (const tile of this.tiles) {
            const n = +tile.dataset.seat;
            if (intersects(tile)) this.seats.add(n);
            tile.classList.toggle('range-selected', this.seats.has(n));
        }
    }

    drawBox(p,x,y) {
        const left = Math.min(x,p.x), top = Math.min(y,p.y);
        const right = Math.max(x,p.x), bottom = Math.max(y,p.y);
        this.box.hidden = false;
        Object.assign(this.box.style, {left:left+'px', top:top+'px',
            width:right-left+'px', height:bottom-top+'px'});
        return tile => {
            const b = tile.getBoundingClientRect();
            return b.left < right && b.right > left && b.top < bottom && b.bottom > top;
        };
    }

    setupAdminSelection() {
        const grid = document.getElementById('seatPickContainer');
        let drag;
        const finish = commit => {
            if (!drag) return;
            if (drag.active) {
                this.box.hidden = true;
                for (const button of grid.children) {
                    const seat = +button.dataset.seat;
                    if (commit) {
                        if (button.classList.contains('is-selected')) this.app.selectedSeats.add(seat);
                        else this.app.selectedSeats.delete(seat);
                    } else button.classList.toggle('is-selected', this.app.selectedSeats.has(seat));
                }
            }
            drag = null;
        };
        grid.addEventListener('pointerdown', e => {
            if (!e.isPrimary || e.button !== 0 || e.pointerType === 'touch') return;
            const start = e.target.closest('.seat-pick');
            drag = {id:e.pointerId, x:e.clientX, y:e.clientY, remove:start?.classList.contains('is-selected')};
        });
        window.addEventListener('pointermove', e => {
            if (!drag || drag.id !== e.pointerId) return;
            if (!drag.active) {
                if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y) < 5) return;
                // ドラッグ時だけグリッドで受け取り、通常のボタンクリックと区別する。
                grid.setPointerCapture(e.pointerId);
                drag.active = true;
            }
            const intersects = this.drawBox(drag,e.clientX,e.clientY);
            for (const button of grid.children) {
                const selected = intersects(button) ? !drag.remove : this.app.selectedSeats.has(+button.dataset.seat);
                button.classList.toggle('is-selected', selected);
            }
        });
        window.addEventListener('pointerup', e => { if (drag?.id === e.pointerId) finish(true); });
        window.addEventListener('pointercancel', () => finish(false));
        window.addEventListener('blur', () => finish(false));
        window.addEventListener('keydown', e => { if (e.key === 'Escape') finish(false); });
    }

    end(e) {
        const p = this.pointer;
        if (!p || !e.isPrimary) return;
        this.stop();
        if (p.touch && !p.active) return;
        if (!p.active) {
            if (!p.seat) this.cancel();
            return;
        }
        if (p.group) {
            const target = document.elementFromPoint(e.clientX,e.clientY)?.closest('.seat');
            if (target) this.drop(+target.dataset.seat);
            else this.cancel();
        } else {
            this.sync();
            if (this.seats.size && !this.selected.length && !e.ctrlKey && !e.metaKey) this.openForm();
        }
    }

    sync() {
        if (this.busy || this.editing) return;
        if (!this.seats.size) return this.clear();
        this.selectionVersion = JSON.stringify(this.selected);
        this.mode = null;
        const groups = new Map();
        for (const r of this.selected) {
            const key = this.key(r);
            groups.set(key, (groups.get(key) || 0) + 1);
        }
        this.filter.replaceChildren(new Option('すべての予約', ''));
        for (const [key, count] of groups) {
            const [start,end,label] = JSON.parse(key);
            this.filter.add(new Option(this.app.formatTime(start)+'〜'+this.app.formatTime(end)+' '+label+' ('+count+'件)', key));
        }
        this.render();
        this.app.updateSeatDraggable();
    }

    onReservationsChanged() {
        if (this.busy || this.editing || !this.seats.size || this.pointer?.active) return;
        if (this.selectionVersion !== JSON.stringify(this.selected)) {
            this.clear();
            this.app.showToast('選択中の予約が変更されました。再度選択してください', 'info');
        }
    }

    render() {
        const records = this.records;
        this.bar.hidden = !!this.mode;
        document.getElementById('rangeAdd').hidden = !!records.length;
        document.getElementById('rangeEdit').hidden = this.seats.size !== 1 || !records.length;
        document.getElementById('rangeDelete').hidden = !records.length;
        for (const t of this.tiles) {
            const n = +t.dataset.seat;
            t.classList.toggle('range-selected', this.filter.value || this.mode
                ? records.some(r => r.seatNo === n) : this.seats.has(n));
        }
        this.position();
    }

    position() {
        if (this.bar.hidden || this.pointer?.active) return;
        const boxes = this.tiles.filter(t => this.seats.has(+t.dataset.seat)).map(t => t.getBoundingClientRect());
        if (!boxes.length) return;
        const left = Math.min(...boxes.map(b => b.left)), right = Math.max(...boxes.map(b => b.right));
        const top = Math.min(...boxes.map(b => b.top)), bottom = Math.max(...boxes.map(b => b.bottom));
        const {offsetWidth:w,offsetHeight:h} = this.bar;
        // 隣の席の中心を塞がないよう、選択範囲の上端に寄せる。
        let x = right + 10, y = top - h/2;
        if (x + w > innerWidth - 8) {
            x = left - 10 - w;
            if (x < 8) {
                x = (left + right - w)/2;
                y = bottom + h + 18 < innerHeight ? bottom + 10 : top - h - 10;
            }
        }
        if (innerWidth <= 768) {
            x = right - w;
            y = top >= h + 18 ? top - h - 10 : bottom + 10;
        }
        this.bar.style.visibility = bottom < 0 || top > innerHeight ? 'hidden' : '';
        this.bar.style.left = Math.max(8,Math.min(x,innerWidth-w-8))+'px';
        this.bar.style.top = Math.max(8,Math.min(y,innerHeight-h-8))+'px';
    }

    edit() {
        const records = this.records;
        const first = records[0];
        this.bar.hidden = true;
        this.app.editReservationFromSidebar(first);
        const modal = this.editor = document.getElementById('editReservationModal');
        modal.querySelector('h3').textContent = records.length === 1 ? '予約編集・'+first.seatNo+'番席' : '予約編集・'+records.length+'件';
        modal.querySelector('#editResSeat').closest('.form-group').hidden = true;
        const body = modal.querySelector('.modal-body');
        const multiple = this.filter.options.length > 2;
        if (multiple) body.prepend(this.filter);
        const fields = () => ({
            name: modal.querySelector('#editResName').value.trim(),
            course: modal.querySelector('#editResCourse').value,
            note: modal.querySelector('#editResNote').value.trim(),
            purposeType: modal.querySelector('input[name="editResPurpose"]:checked')?.value,
            startMin: +modal.querySelector('#editResStart').value,
            endMin: +modal.querySelector('#editResEnd').value
        });
        const initial = fields();
        if (records.length > 1) {
            const info = document.createElement('p');
            info.textContent = '先頭の予約を表示しています。変更した項目だけを全件に反映します。';
            body.prepend(info);
        }
        const footer = modal.querySelector('.modal-footer');
        const close = () => { modal.remove(); this.editor = null; };
        modal.querySelector('.close-btn').onclick = footer.querySelector('.cancel-btn').onclick = () => {
            close();
            this.filter.value = '';
            this.render();
        };
        const extra = (label, fn) => {
            const button = document.createElement('button');
            button.className = 'cancel-btn';
            button.textContent = label;
            button.onclick = () => { close(); fn(); };
            footer.prepend(button);
        };
        extra('複製', () => {
            if (records.length === 1) {
                this.clear();
                this.app.showDuplicateReservationModal(first);
            } else {
                this.place('copy');
                this.app.showToast('複製先を選択してください（基準 '+this.anchor+'番席）','info');
            }
        });
        extra('予約を追加', () => this.openForm());
        if (this.filter.value) {
            const remove = document.createElement('button');
            remove.className = 'cancel-btn';
            remove.textContent = '選択分を削除';
            remove.onclick = () => this.save('delete');
            footer.prepend(remove);
        }
        footer.querySelector('.submit-btn').onclick = () => {
            const values = fields();
            if (!values.name || values.startMin >= values.endMin) return this.app.showToast('名前と時間を確認してください','error');
            const changes = Object.fromEntries(Object.entries(values).filter(([k,v]) => v !== initial[k]));
            if (!Object.keys(changes).length) return this.cancel();
            this.save('edit', changes);
        };
    }

    openForm() {
        this.filter.value = '';
        this.render();
        this.editing = true;
        this.bar.hidden = true;
        this.app.showSidePanel(null);
        document.getElementById('reservationsList').hidden = true;
        document.getElementById('seatInfoText').textContent = [...this.seats].sort((a,b)=>a-b).join('・')+'番席';
        document.getElementById('sideSubmitBtn').textContent = this.seats.size+'席に予約を登録';
    }

    // 7Fの通路など、席番号が連続しない場所もグリッド上の位置で対応付ける。
    place(mode, anchor) {
        this.mode = mode;
        this.anchor = anchor || Math.min(...this.records.map(r => r.seatNo));
        this.grid = new Map(this.tiles.map(tile => {
            const css = getComputedStyle(tile);
            return [+tile.dataset.seat, {row:+css.gridRowStart, col:+css.gridColumnStart}];
        }));
        this.render();
    }

    mapping(target) {
        const from = this.grid.get(this.anchor), to = this.grid.get(target);
        const map = new Map();
        for (const r of this.records) {
            const pos = this.grid.get(r.seatNo);
            const dest = [...this.grid].find(([,p]) =>
                p.row === pos.row + to.row - from.row && p.col === pos.col + to.col - from.col);
            map.set(r.seatNo, dest?.[0]);
        }
        return map;
    }

    overlaps(a,b) { return a.startMin < b.endMin && b.startMin < a.endMin; }

    valid(map, rows) {
        const records = this.records;
        const moving = new Set(['move','cut'].includes(this.mode) ? records.map(r => r.id) : []);
        if (this.mode === 'cut' && map.get(this.anchor) === this.anchor) return false;
        return records.length && records.every(r => map.get(r.seatNo) &&
            !rows.some(o => !moving.has(o.id) && o.seatNo === map.get(r.seatNo) && this.overlaps(o,r)));
    }

    preview(tile) {
        this.tiles.forEach(t => t.classList.remove('range-ok','range-ng'));
        if (!this.mode || !tile) return;
        const map = this.mapping(+tile.dataset.seat);
        const valid = this.valid(map, this.app.reservations);
        const destinations = new Set(map.values());
        for (const t of this.tiles) {
            if (destinations.has(+t.dataset.seat)) t.classList.add(valid ? 'range-ok' : 'range-ng');
        }
    }

    drop(target) {
        const map = this.mapping(target);
        if (this.mode === 'move') {
            if (target !== this.anchor && this.valid(map, this.app.reservations)) return this.save('move',map);
            this.mode = null;
            this.render();
            if (target !== this.anchor) this.app.showToast('移動先の配置または予約時間が重なっています','error');
            return;
        }
        if (target === this.anchor || !this.valid(map, this.app.reservations)) {
            return this.app.showToast('元の席と異なる、同じ配置で空いている場所を選んでください', 'error');
        }
        const pairs = [...map].sort(([a],[b])=>a-b).map(([a,b])=>a+'→'+b).join('、');
        if (confirm(this.records.length+'件を複製しますか？\n席番号　'+pairs)) {
            this.save(this.mode, map);
        }
    }

    async save(action, data) {
        if (this.busy) return;
        const {currentDate:date,currentFloor:floor} = this.app;
        const seats = [...this.seats];
        const records = this.records;
        const label = {add:'登録',copy:'複製',move:'移動',delete:'削除',edit:'更新'}[action];
        const affected = [...new Set(records.map(r=>r.seatNo))].sort((a,b)=>a-b);
        if (action === 'delete' && !confirm(date+' '+floor+'　'+affected.length+
            '席・'+records.length+'件を削除しますか？\n'+affected.join('・')+'番席\n'+this.filter.selectedOptions[0].text+'\nこの操作は元に戻せません。')) return;
        this.busy = true;
        const container = this.layout.closest('.container');
        container.inert = true;
        if (this.editor) this.editor.inert = true;
        try {
            const snapshot = await reservationsCollection.where('date','==',date).where('floor','==',floor).get({source:'server'});
            const rows = snapshot.docs.map(doc => ({...doc.data(),id:doc.id}));
            const batch = db.batch();
            let count = 0;
            const now = new Date();
            if (action === 'add') {
                const available = seats.filter(n => !rows.some(r => r.seatNo === n && this.overlaps(data,r)));
                const skipped = seats.filter(n => !available.includes(n));
                if (!available.length) return this.app.showToast('選択した全席で時間帯が重複しています','error');
                if (skipped.length && !confirm(skipped.join('・')+'番席は時間が重なります。\n残りの'+available.length+'席に登録しますか？')) return;
                for (const seatNo of available) {
                    batch.set(reservationsCollection.doc(), {...data,date,floor,seatNo,createdAt:now,updatedAt:now});
                    count++;
                }
            } else {
                const changed = records.some(r => {
                    const fresh = rows.find(o => o.id === r.id);
                    return !fresh || Object.keys(r).some(k => JSON.stringify(r[k]) !== JSON.stringify(fresh[k]));
                });
                if (changed || (['move','copy'].includes(action) && !this.valid(data,rows))) {
                    this.clear();
                    return this.app.showToast('予約が変わりました。再度選択してください','error');
                }
                if (action === 'edit') {
                    const ids = new Set(records.map(r=>r.id));
                    const updated = rows.map(r=>ids.has(r.id) ? {...r,...data} : r);
                    if (updated.some(r=>ids.has(r.id) && (r.startMin >= r.endMin ||
                        updated.some(o=>r.id !== o.id && r.seatNo === o.seatNo && this.overlaps(r,o))))) {
                        return this.app.showToast('予約時間が不正か、他の予約と重なっています','error');
                    }
                }
                for (const {id,batchId,...r} of records) {
                    if (action === 'delete') batch.delete(reservationsCollection.doc(id));
                    else if (action === 'edit') batch.update(reservationsCollection.doc(id), {...data,updatedAt:now});
                    else if (action === 'move') batch.update(reservationsCollection.doc(id), {seatNo:data.get(r.seatNo),updatedAt:now});
                    else batch.set(reservationsCollection.doc(), {...r,seatNo:data.get(r.seatNo),createdAt:now,updatedAt:now});
                    count++;
                }
            }
            await batch.commit();
            this.app.hideSidePanel();
            this.clear();
            this.app.showToast(count+'件を'+label+'しました','success');
        } catch (error) {
            console.error(error);
            this.app.showToast(label+'に失敗しました。予約内容と通信状態を確認してください','error');
        } finally {
            if (this.editor) this.editor.inert = false;
            if (action === 'move' && this.mode === 'move') {
                this.mode = null;
                this.render();
            }
            container.inert = false;
            this.busy = false;
        }
    }
}
