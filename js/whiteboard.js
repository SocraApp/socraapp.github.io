(() => {
  'use strict';

  const {element, button, previewAttachment, plotCard, validPlot, imageTypes} = SocraBoardUI;
  const canvasWidth = 3200;
  const canvasHeight = 2200;
  const labels = {note:'Note', sticky:'Sticky note', frame:'Frame', rectangle:'Rectangle',
    ellipse:'Ellipse', arrow:'Arrow', file:'File', graph:'Graph'};
  const sizes = {note:[320,230], sticky:[240,160], frame:[540,340], rectangle:[220,125],
    ellipse:[200,125], arrow:[20,20], file:[260,190], graph:[300,185]};
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const svg = (tag) => document.createElementNS('http://www.w3.org/2000/svg', tag);
  const makeButton = (label, callback) => button(label, callback, 'board-button');
  const expandSelection = event => event.shiftKey || event.ctrlKey || event.metaKey;

  class SocraWhiteboard {
    constructor(root, {sb, assets, onChange, onFiles, onAsk, onReply, renderMarkdown, report}) {
      Object.assign(this, {root, sb, assets, onChange, onFiles, onAsk, onReply, renderMarkdown, report});
      this.items = new Map();
      this.files = new Map();
      this.selected = new Set();
      this.undoStack = [];
      this.redoStack = [];
      this.nodes = new Map();
      this.camera = {x:24, y:24, scale:1};
      this.generation = 0;
      this.arrowStart = null;
      this.multi = false;

      const toolbar = element('div', 'board-toolbar');
      toolbar.setAttribute('aria-label', 'Whiteboard tools');
      this.addButtons = ['note','sticky'].map(kind => makeButton('+ ' + labels[kind], () => this.edit(this.draft(kind))));
      const menu = element('select', 'board-button');
      menu.setAttribute('aria-label', 'Add a whiteboard item');
      for (const [value, label] of [['','Add item…'], ['frame','Frame'], ['rectangle','Rectangle'],
        ['ellipse','Ellipse'], ['arrow','Arrow'], ['graph','Graph'], ['file','File']]) {
        const option = element('option', '', label);
        option.value = value;
        menu.append(option);
      }
      menu.addEventListener('change', () => {
        const kind = menu.value;
        menu.value = '';
        if (kind === 'file') this.onFiles();
        else if (kind === 'arrow') this.startArrow();
        else if (kind) this.edit(this.draft(kind));
      });
      this.addButtons.push(menu);
      this.undoButton = makeButton('Undo', () => this.history(false));
      this.redoButton = makeButton('Redo', () => this.history(true));
      toolbar.append(...this.addButtons, this.undoButton, this.redoButton);

      this.viewport = element('div', 'board-viewport');
      this.viewport.tabIndex = 0;
      this.viewport.setAttribute('aria-label', 'Whiteboard canvas');
      this.stage = element('div', 'board-stage');
      this.wires = svg('svg');
      this.wires.setAttribute('class', 'board-wires');
      this.wires.setAttribute('viewBox', '0 0 3200 2200');
      this.wires.setAttribute('aria-label', 'Connectors');
      this.stage.append(this.wires);
      this.viewport.append(element('div','board-pan-surface'),this.stage);
      this.empty = element('div', 'board-empty');
      this.empty.append(element('strong', '', 'Start with a note'), element('span', '', 'Or add a file, shape, or graph.'));
      this.viewport.append(this.empty);

      const footer = element('div', 'board-footer');
      this.status = element('span', 'board-status');
      this.status.setAttribute('role','status');
      this.askButton = makeButton('Ask Socra', () => this.onAsk());
      this.deleteButton = makeButton('Delete', () => this.deleteSelection());
      this.selectButton = makeButton('Multi-select', () => {
        this.multi = !this.multi;
        this.syncSelection();
      });
      this.selectButton.setAttribute('aria-pressed','false');
      const zoom = element('div', 'board-zoom');
      const zoomOut = makeButton('−', () => this.zoom(0.8));
      const zoomIn = makeButton('+', () => this.zoom(1.25));
      zoomOut.setAttribute('aria-label','Zoom out');
      zoomIn.setAttribute('aria-label','Zoom in');
      this.zoomLabel = element('span');
      zoom.append(zoomOut, this.zoomLabel, zoomIn, makeButton('Fit', () => this.fit()));
      footer.append(this.status, this.selectButton, this.askButton, this.deleteButton, zoom);
      root.append(toolbar, this.viewport, footer);

      this.viewport.addEventListener('pointerdown', event => this.pan(event));
      this.viewport.addEventListener('wheel', event => {
        if (event.target.closest('.board-card-body') && !event.ctrlKey && !event.metaKey &&
            event.target.closest('.board-card-body').scrollHeight > event.target.closest('.board-card-body').clientHeight) return;
        event.preventDefault();
        if (event.ctrlKey || event.metaKey) this.zoom(Math.exp(-event.deltaY * 0.012), event.clientX, event.clientY);
        else {
          this.camera.x -= event.deltaX;
          this.camera.y -= event.deltaY;
          this.positionCamera();
        }
      }, {passive:false});
      this.viewport.addEventListener('keydown', event => this.keydown(event));
      this.draw();
    }

    reset(board, files = []) {
      this.generation++;
      this.board = board;
      this.items.clear();
      this.files = new Map(files.map(file => [file.id, file]));
      this.selected.clear();
      this.undoStack.length = this.redoStack.length = 0;
      this.arrowStart = null;
      this.multi = false;
      this.busy = false;
      this.refreshPending = false;
      this.loading = !!board;
      this.camera = {x:24, y:24, scale:1};
      this.draw();
    }

    async refresh(fit = false) {
      if (!this.board) return;
      if (this.busy) { this.refreshPending = true; return; }
      this.loading = true;
      this.syncSelection();
      const generation = this.generation;
      const chatId = this.board.chat_id;
      const rows = [];
      try {
        for (let start = 0;; start += 250) {
          const {data, error} = await this.sb.from('whiteboard_items').select('*')
            .eq('chat_id', chatId).eq('deleted',false).order('id').range(start, start + 249);
          if (generation !== this.generation) return;
          if (error) throw error;
          rows.push(...data);
          if (data.length < 250) break;
        }
        const activeIds = new Set(rows.map(item => item.id));
        for (const id of this.selected) if (!activeIds.has(id)) this.selected.delete(id);
        const deleted = [...this.items.values()].filter(item => item.deleted && !activeIds.has(item.id));
        this.items = new Map([...rows,...deleted].map(item => [item.id, item]));
      } catch {
        this.report('Could not load whiteboard items. Reopen the chat to try again.', true);
      } finally {
        if (generation === this.generation) {
          this.loading = false;
          if (fit) this.needsFit = true;
          this.draw();
          this.show();
        }
      }
    }

    show() {
      if (this.needsFit && this.viewport.clientWidth && this.viewport.clientHeight) {
        this.needsFit = false;
        this.fit();
      }
    }

    active() { return [...this.items.values()].filter(item => !item.deleted); }

    draft(kind, overrides = {}, pending = []) {
      const [width,height] = sizes[kind];
      const {x,y,scale} = this.camera;
      const [left,top] = [clamp(Math.round((28-x)/scale),0,canvasWidth-width),
        clamp(Math.round((28-y)/scale),0,canvasHeight-height)];
      const boxes = [...this.active(),...pending].filter(item => item.kind !== 'arrow' && item.kind !== 'frame');
      const points = [[left,top], ...boxes.flatMap(box => [[box.x+box.width+20,box.y],[box.x,box.y+box.height+20]])];
      points.sort(([ax,ay],[bx,by]) => Math.hypot(ax-left,ay-top) - Math.hypot(bx-left,by-top));
      const [startX,startY] = points.find(([px,py]) =>
        px+width<=canvasWidth && py+height<=canvasHeight &&
        boxes.every(box => px+width+12<=box.x || px>=box.x+box.width+12 || py+height+12<=box.y || py>=box.y+box.height+12)
      ) || [left,top];
      return {id:crypto.randomUUID(), chat_id:this.board.chat_id, kind,
        title:labels[kind], body:'', x:startX, y:startY,
        width, height, assistant:false, deleted:false, revision:0, reply_id:null,
        anchor_id:null, asset_id:null, source_id:null, target_id:null, graph:null, ...overrides};
    }

    async commit(next, record = true) {
      if (this.busy || this.loading || !this.board || !next.length) return false;
      const generation = this.generation;
      const board = this.board;
      const before = next.map(item => this.items.get(item.id) || {...item, deleted:true});
      const payload = next.map(({created_at, ...item}) => ({...item, revision:this.items.get(item.id)?.revision ?? 0}));
      this.busy = true;
      this.syncSelection();
      try {
        const {data, error} = await this.sb.from('whiteboard_items').upsert(payload).select();
        if (error) throw error;
        if (generation !== this.generation) return true;
        for (const item of data) this.items.set(item.id, item);
        if (record) {
          this.undoStack.push({before, after:data});
          if (this.undoStack.length > 50) this.undoStack.shift();
          this.redoStack.length = 0;
        }
        for (const id of this.selected) if (this.items.get(id)?.deleted) this.selected.delete(id);
        this.draw();
        this.sb.from('workspace_documents').update({updated_at:new Date().toISOString()})
          .eq('id',board.id).then(() => {});
        return true;
      } catch (error) {
        this.report(error.code === '40001' ? 'Another tab changed this item. Reopen the board to load the latest version.' :
          'Could not save that whiteboard change. Try again.', true);
        this.draw();
        return false;
      } finally {
        if (generation === this.generation) {
          this.busy = false;
          this.syncSelection();
          if (this.refreshPending) {
            this.refreshPending = false;
            this.refresh();
          }
        }
      }
    }

    async history(redo) {
      const from = redo ? this.redoStack : this.undoStack;
      const to = redo ? this.undoStack : this.redoStack;
      const entry = from.at(-1);
      if (!entry) return;
      if (await this.commit(redo ? entry.after : entry.before, false) && from.at(-1) === entry) {
        from.pop();
        to.push(entry);
        this.syncSelection();
      }
    }

    select(id, multiple = false) {
      if (this.arrowStart !== null && this.items.get(id)?.kind !== 'arrow') {
        if (!this.arrowStart) { this.arrowStart = id; this.syncSelection(); return; }
        const source_id = this.arrowStart;
        this.arrowStart = null;
        if (source_id !== id) this.commit([this.draft('arrow', {source_id, target_id:id})]);
        this.syncSelection();
        return;
      }
      if (!multiple) this.selected.clear();
      if (multiple && this.selected.has(id)) this.selected.delete(id);
      else this.selected.add(id);
      this.syncSelection();
    }

    startArrow() {
      const items = [...this.selected].filter(id => this.items.get(id)?.kind !== 'arrow');
      if (items.length === 2) this.commit([this.draft('arrow',{source_id:items[0],target_id:items[1]})]);
      else { this.arrowStart = ''; this.syncSelection(); }
    }

    deleteSelection() {
      const ids = new Set(this.selected);
      const removed = this.active().filter(item => ids.has(item.id) ||
        (item.kind === 'arrow' && (ids.has(item.source_id) || ids.has(item.target_id))));
      this.commit(removed.map(item => ({...item,deleted:true})));
    }

    async addFiles(files) {
      if (!this.board) return false;
      const cards = [];
      for (const file of files) this.files.set(file.id, file);
      for (const file of files) cards.push(this.draft('file',{asset_id:file.id,title:file.name},cards));
      return await this.commit(cards);
    }

    async addPlot(plot) {
      if (!validPlot(plot)) return;
      const item = this.draft('graph',{title:plot.title || 'Function plot',graph:plot});
      if (await this.commit([item])) this.focusItem(item.id);
    }

    edit(item) {
      if (this.busy || this.loading || item.assistant || ['file','arrow'].includes(item.kind)) return;
      const fresh = !this.items.has(item.id);
      const save = async changes => {
        const saved = await this.commit([{...item,...changes}]);
        if (saved && fresh) requestAnimationFrame(() => {
          if (this.items.has(item.id)) this.focusItem(item.id);
        });
        return saved;
      };
      if (item.kind === 'note') this.editNote(item, save);
      else this.editFields(item, save);
    }

    editNote(item, save) {
      const dialog = document.getElementById('board-note-dialog');
      const title = dialog.querySelector('#board-note-title');
      const host = dialog.querySelector('#board-note-editor');
      const error = dialog.querySelector('#board-note-error');
      const saveButton = dialog.querySelector('[data-save]');
      const closeButtons = [...dialog.querySelectorAll('[data-close]')];
      const toolbar = dialog.querySelector('.format-bar');
      title.value = item.title;
      error.textContent = '';
      host.replaceChildren();
      toolbar.hidden = false;
      dialog.showModal();
      title.focus();
      const editor = new MarkdownEditor(host,{content:item.body});
      let fallback;
      editor.ready.catch(() => {
        if (!dialog.open) return;
        fallback = element('textarea', 'board-note-fallback');
        fallback.setAttribute('aria-label','Markdown note');
        fallback.value = item.body;
        host.replaceChildren(fallback);
        toolbar.hidden = true;
      });
      toolbar.onclick = event => {
        const format = event.target.closest('[data-format]')?.dataset.format;
        if (format && !fallback) editor.insertFormatting(format);
      };
      const heading = toolbar.querySelector('select');
      heading.onchange = () => {
        if (heading.value) editor.insertHeading(Number(heading.value));
        heading.value = '';
      };
      closeButtons.forEach(button => { button.onclick = () => dialog.close(); });
      dialog.oncancel = event => { if (saveButton.disabled) event.preventDefault(); };
      saveButton.onclick = async () => {
        saveButton.disabled = true;
        closeButtons.forEach(button => { button.disabled = true; });
        if (await save({title:title.value.trim() || 'Note',body:fallback?.value ?? editor.getContent()})) dialog.close();
        else error.textContent = 'The note could not be saved.';
        saveButton.disabled = false;
        closeButtons.forEach(button => { button.disabled = false; });
      };
      dialog.addEventListener('close', () => editor.destroy(), {once:true});
    }

    editFields(item, save) {
      const dialog = element('dialog','board-dialog board-field-dialog');
      const form = element('form');
      const header = element('header');
      const name = labels[item.kind];
      dialog.setAttribute('aria-label','Edit ' + name.toLowerCase());
      header.append(element('h2','','Edit ' + name.toLowerCase()),button('×', () => dialog.close()));
      header.lastChild.setAttribute('aria-label','Close editor');
      const field = (label, value, type = 'text') => {
        const wrapper = element('label','',label);
        const input = element(type === 'textarea' ? 'textarea' : 'input');
        if (type !== 'textarea') input.type = type;
        input.value = value;
        if (type === 'number') input.step = 'any';
        wrapper.append(input);
        form.append(wrapper);
        return input;
      };
      form.append(header);
      const title = field('Title',item.title);
      title.maxLength = 200;
      let detail, expression, bounds;
      let xLabel, yLabel;
      if (item.kind === 'sticky') detail = field('Text',item.body,'textarea');
      if (item.kind === 'graph') {
        expression = field('Expression in x (use a for a slider)',item.graph?.expression || 'x^2');
        const names = {xMin:'x minimum',xMax:'x maximum',yMin:'y minimum',yMax:'y maximum'};
        bounds = Object.fromEntries(Object.entries(names).map(([key,label]) =>
          [key,field(label,item.graph?.[key] ?? (key.endsWith('Min') ? -10 : 10),'number')]));
        xLabel = field('x axis label',item.graph?.xLabel || 'x');
        yLabel = field('y axis label',item.graph?.yLabel || 'y');
        xLabel.maxLength = yLabel.maxLength = 40;
      }
      const status = element('p','board-field-status');
      status.setAttribute('role','status');
      const footer = element('footer');
      const cancel = button('Cancel', () => dialog.close());
      const submit = element('button','board-primary','Save');
      submit.type = 'submit';
      footer.append(cancel,submit);
      form.append(status,footer);
      dialog.append(form);
      document.body.append(dialog);
      dialog.showModal();
      dialog.addEventListener('close', () => dialog.remove(), {once:true});
      dialog.addEventListener('cancel',event => { if (submit.disabled) event.preventDefault(); });
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const changes = {title:title.value.trim() || name,body:detail?.value || ''};
        if (expression) {
          changes.graph = {title:changes.title,expression:expression.value.trim(),xLabel:xLabel.value.trim(),yLabel:yLabel.value.trim(),
            ...Object.fromEntries(Object.entries(bounds).map(([key,input]) => [key,input.valueAsNumber]))};
          if (!validPlot(changes.graph)) { status.textContent = 'Enter a supported expression and increasing axis limits.'; return; }
        }
        submit.disabled = cancel.disabled = header.lastChild.disabled = true;
        if (await save(changes)) dialog.close();
        else status.textContent = 'The item could not be saved.';
        submit.disabled = cancel.disabled = header.lastChild.disabled = false;
      });
    }

    draw() {
      const previous = document.activeElement;
      const focusedId = previous?.closest('.board-card')?.dataset.itemId;
      const focusSelector = previous?.classList.contains('board-resize') ? '.board-resize' : '.board-card-grip';
      for (const node of this.nodes.values()) node.remove();
      this.nodes.clear();
      this.wires.replaceChildren();
      const marker = svg('marker');
      marker.id = 'board-arrowhead';
      for (const [key,value] of Object.entries({viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:7,markerHeight:7,orient:'auto-start-reverse'})) marker.setAttribute(key,value);
      const head = svg('path');
      head.setAttribute('d','M 0 0 L 10 5 L 0 10 z');
      head.setAttribute('fill','context-stroke');
      marker.append(head);
      const defs = svg('defs');
      defs.append(marker);
      this.wires.append(defs);
      for (const item of this.active()) {
        if (item.kind === 'arrow') this.drawWire(item);
        else {
          this.drawCard(item);
          if (item.anchor_id) this.drawWire(item,true);
        }
      }
      this.empty.hidden = this.loading || this.active().length > 0 || !this.board;
      this.syncSelection();
      this.positionCamera();
      if (focusedId) this.nodes.get(focusedId)?.querySelector(focusSelector)?.focus({preventScroll:true});
    }

    drawCard(item) {
      const card = element('article','board-card board-kind-' + item.kind);
      if (item.assistant) card.classList.add('board-assistant');
      card.dataset.itemId = item.id;
      const header = element('div','board-card-head');
      const grip = button(item.title || labels[item.kind], event => {
        if (!event.detail) this.select(item.id,expandSelection(event) || this.multi);
      }, 'board-card-grip');
      grip.setAttribute('aria-label',(item.title || labels[item.kind]) + ', ' + labels[item.kind]);
      grip.addEventListener('pointerdown',event => this.move(event,item));
      grip.addEventListener('dblclick',() => this.edit(item));
      header.append(grip);
      if (!item.assistant && item.kind !== 'file') {
        const edit = button('Edit', () => this.edit(item), 'board-card-action');
        edit.setAttribute('aria-label','Edit ' + (item.title || labels[item.kind]));
        header.append(edit);
      }
      card.append(header);
      const body = element('div','board-card-body');
      if (item.kind === 'note') {
        body.classList.add('message-bubble');
        if (item.body) this.renderMarkdown(body,item.body);
        else body.append(element('span','board-card-empty','Empty note'));
      } else if (item.kind === 'sticky') body.append(element('p','',item.body));
      if (item.kind === 'graph' && validPlot(item.graph)) body.append(plotCard(item.graph,true,false));
      if (item.kind === 'file') {
        const file = this.files.get(item.asset_id);
        if (file) {
          if (imageTypes.includes(file.mime)) body.append(this.assets.thumbnail(file));
          const fileLabel = file.mime === 'application/pdf'
            ? (file.pdf_context?.scans?.length ? 'PDF · includes scanned pages' : 'PDF')
            : (imageTypes.includes(file.mime) ? 'Image' : 'Text file');
          body.append(element('span','board-file-label',fileLabel),
            makeButton('Preview',() => previewAttachment(this.assets,file)));
        } else body.append(element('span','board-card-empty','File unavailable'));
      }
      if (item.reply_id) body.append(makeButton('View reply',() => this.onReply(item.reply_id)));
      card.append(body);
      card.addEventListener('click',event => {
        if (!event.target.closest('button, a, input') && !window.getSelection()?.toString()) {
          this.select(item.id,expandSelection(event) || this.multi);
        }
      });
      const resize = button('', () => {}, 'board-resize');
      resize.setAttribute('aria-label','Resize ' + (item.title || labels[item.kind]));
      resize.addEventListener('pointerdown',event => this.move(event,item,true));
      resize.addEventListener('keydown',event => {
        const delta = {ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}[event.key];
        if (!delta) return;
        event.preventDefault();
        event.stopPropagation();
        this.commit([this.shift(item,delta[0],delta[1],true)]);
      });
      card.append(resize);
      this.nodes.set(item.id,card);
      this.stage.append(card);
      this.styleCard(card,item);
    }

    styleCard(card,item) {
      card.style.left = item.x + 'px';
      card.style.top = item.y + 'px';
      card.style.width = item.width + 'px';
      card.style.height = item.height + 'px';
    }

    drawWire(item, anchored = false) {
      const path = svg('line');
      path.classList.add(anchored ? 'board-anchor-wire' : 'board-arrow-wire');
      if (!anchored) {
        path.setAttribute('marker-end','url(#board-arrowhead)');
        path.setAttribute('tabindex','0');
        path.setAttribute('role','button');
        path.setAttribute('aria-label','Select arrow');
        path.addEventListener('click',event => this.select(item.id,expandSelection(event) || this.multi));
        path.addEventListener('keydown',event => {
          if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); this.select(item.id,expandSelection(event) || this.multi); }
        });
        this.nodes.set(item.id,path);
      }
      path.dataset.from = anchored ? item.anchor_id : item.source_id;
      path.dataset.to = anchored ? item.id : item.target_id;
      this.wires.append(path);
      this.positionWire(path);
    }

    positionWire(path, changes = new Map()) {
      const from = changes.get(path.dataset.from) || this.items.get(path.dataset.from);
      const to = changes.get(path.dataset.to) || this.items.get(path.dataset.to);
      if (!from || !to || from.deleted || to.deleted) { path.style.display = 'none'; return; }
      const point = (origin,target) => {
        const cx = origin.x + origin.width / 2, cy = origin.y + origin.height / 2;
        const dx = target.x + target.width / 2 - cx, dy = target.y + target.height / 2 - cy;
        const ratio = Math.max(Math.abs(dx) / (origin.width / 2), Math.abs(dy) / (origin.height / 2), 0.001);
        return [cx + dx / ratio, cy + dy / ratio];
      };
      const start = point(from,to), end = point(to,from);
      [start[0],start[1],end[0],end[1]].forEach((value,i) => path.setAttribute(['x1','y1','x2','y2'][i],value));
    }

    syncSelection() {
      for (const [id,node] of this.nodes) {
        node.classList.toggle('is-selected',this.selected.has(id));
        const control = node.querySelector('.board-card-grip') || node;
        control.setAttribute('aria-pressed',String(this.selected.has(id)));
      }
      const count = this.selected.size;
      this.status.textContent = this.loading ? 'Loading…' : this.busy ? 'Saving…' :
        this.arrowStart !== null ? (this.arrowStart ? 'Select the arrow’s destination' : 'Select the arrow’s start') :
        count ? count + ' selected' : '';
      this.selectButton.setAttribute('aria-pressed',String(this.multi));
      this.askButton.disabled = this.deleteButton.disabled = !count || this.busy || this.loading;
      this.undoButton.disabled = this.busy || !this.undoStack.length;
      this.redoButton.disabled = this.busy || !this.redoStack.length;
      for (const button of this.addButtons) button.disabled = !this.board || this.busy || this.loading;
      this.onChange();
    }

    track(event, onMove, onEnd) {
      const target = event.currentTarget;
      const pointer = event.pointerId;
      target.setPointerCapture(pointer);
      const move = next => { if (next.pointerId === pointer) onMove(next); };
      const end = next => {
        if (next.pointerId !== pointer) return;
        target.removeEventListener('pointermove',move);
        target.removeEventListener('pointerup',end);
        target.removeEventListener('pointercancel',end);
        target.removeEventListener('lostpointercapture',end);
        onEnd(next.type !== 'pointerup');
      };
      target.addEventListener('pointermove',move);
      target.addEventListener('pointerup',end);
      target.addEventListener('pointercancel',end);
      target.addEventListener('lostpointercapture',end);
    }

    pan(event) {
      if (event.button !== 0 && event.button !== 1) return;
      if (event.target.closest('.board-card, .board-arrow-wire')) return;
      const start = {...this.camera};
      this.track(event,next => {
        this.camera.x = start.x + next.clientX - event.clientX;
        this.camera.y = start.y + next.clientY - event.clientY;
        this.positionCamera();
      }, cancelled => {
        if (!cancelled && start.x === this.camera.x && start.y === this.camera.y && this.arrowStart === null) {
          this.selected.clear();
          this.syncSelection();
        }
      });
    }

    shift(item,dx,dy,resize) {
      if (resize) return {...item,
        width:clamp(item.width + dx,120,canvasWidth-item.x),
        height:clamp(item.height + dy,80,canvasHeight-item.y)};
      return {...item,x:clamp(item.x+dx,0,canvasWidth-item.width),y:clamp(item.y+dy,0,canvasHeight-item.height)};
    }

    move(event,item,resize = false) {
      if (event.button !== 0 || this.busy || this.loading) return;
      const multi = expandSelection(event) || this.multi;
      if (this.arrowStart !== null || (multi && !resize)) { this.select(item.id,multi); return; }
      if (!this.selected.has(item.id) || resize) this.select(item.id);
      if (!resize) event.currentTarget.focus({preventScroll:true});
      const moving = resize ? [item] : this.movableSelection();
      let changes = new Map();
      const scale = this.camera.scale;
      this.track(event,next => {
        const dx = Math.round((next.clientX-event.clientX)/scale);
        const dy = Math.round((next.clientY-event.clientY)/scale);
        changes = new Map(moving.map(row => [row.id,this.shift(row,dx,dy,resize)]));
        for (const [id,row] of changes) this.styleCard(this.nodes.get(id),row);
        for (const wire of this.wires.querySelectorAll('line')) this.positionWire(wire,changes);
      }, cancelled => {
        if (cancelled) { this.draw(); return; }
        const changed = [...changes.values()].filter(row => {
          const old = this.items.get(row.id);
          return row.x !== old.x || row.y !== old.y || row.width !== old.width || row.height !== old.height;
        });
        if (changed.length) this.commit(changed);
        else if (!resize) this.select(item.id);
      });
    }

    keydown(event) {
      if (event.key === 'Escape') {
        this.arrowStart = null;
        this.selected.clear();
        this.syncSelection();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        this.deleteSelection();
      } else if ((event.ctrlKey || event.metaKey) && ['z','y'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        this.history(event.shiftKey || event.key.toLowerCase() === 'y');
      } else {
        const delta = {ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}[event.key];
        if (!delta) return;
        event.preventDefault();
        const selected = this.movableSelection();
        if (selected.length) this.commit(selected.map(item => this.shift(item,delta[0],delta[1],false)));
        else {
          this.camera.x -= delta[0] * 2;
          this.camera.y -= delta[1] * 2;
          this.positionCamera();
        }
      }
    }

    movableSelection() {
      const rows = this.active();
      const frames = rows.filter(item => item.kind === 'frame' && this.selected.has(item.id));
      return rows.filter(item => item.kind !== 'arrow' && (this.selected.has(item.id) || frames.some(frame =>
        item.x >= frame.x && item.y >= frame.y &&
        item.x + item.width <= frame.x + frame.width && item.y + item.height <= frame.y + frame.height)));
    }

    positionCamera() {
      const {scale} = this.camera;
      const width = this.viewport.clientWidth;
      const height = this.viewport.clientHeight;
      this.camera.x = clamp(this.camera.x, Math.min(80,width/2) - canvasWidth*scale, Math.max(0,width-80));
      this.camera.y = clamp(this.camera.y, Math.min(80,height/2) - canvasHeight*scale, Math.max(0,height-80));
      const {x,y} = this.camera;
      this.stage.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
      this.viewport.style.setProperty('--board-grid', 24*scale + 'px');
      this.viewport.style.setProperty('--board-offset',x + 'px ' + y + 'px');
      this.zoomLabel.textContent = Math.round(scale*100) + '%';
    }

    zoom(factor, clientX, clientY) {
      const rect = this.viewport.getBoundingClientRect();
      const x = clientX == null ? rect.width/2 : clientX-rect.left;
      const y = clientY == null ? rect.height/2 : clientY-rect.top;
      const scale = clamp(this.camera.scale*factor,0.1,2);
      this.camera.x = x - (x-this.camera.x) * scale / this.camera.scale;
      this.camera.y = y - (y-this.camera.y) * scale / this.camera.scale;
      this.camera.scale = scale;
      this.positionCamera();
    }

    fit() {
      const items = this.active().filter(item => item.kind !== 'arrow');
      if (!items.length) this.camera = {x:24,y:24,scale:1};
      else {
        const left = Math.min(...items.map(item => item.x)), top = Math.min(...items.map(item => item.y));
        const width = Math.max(...items.map(item => item.x+item.width)) - left;
        const height = Math.max(...items.map(item => item.y+item.height)) - top;
        const scale = clamp(Math.min((this.viewport.clientWidth-56)/width,(this.viewport.clientHeight-56)/height),0.1,1);
        this.camera = {scale,x:(this.viewport.clientWidth-width*scale)/2 - left*scale,
          y:(this.viewport.clientHeight-height*scale)/2 - top*scale};
      }
      this.positionCamera();
    }

    focusItem(id) {
      const item = this.items.get(id);
      if (!item || item.deleted) return false;
      this.select(id);
      if (item.kind !== 'arrow') {
        const scale = clamp(this.camera.scale,0.5,1);
        this.camera = {scale,x:this.viewport.clientWidth/2-(item.x+item.width/2)*scale,
          y:this.viewport.clientHeight/2-(item.y+item.height/2)*scale};
        this.positionCamera();
      }
      const node = this.nodes.get(id);
      (node?.querySelector('.board-card-grip') || node)?.focus({preventScroll:true});
      return true;
    }
  }

  window.SocraWhiteboard = SocraWhiteboard;
})();
