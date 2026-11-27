(() => {
  'use strict';

  const {element, button, previewAttachment, plotCard, validPlot, normalizeExpression, plotDefaults, imageTypes} = SocraBoardUI;
  const canvasWidth = 3200;
  const canvasHeight = 2200;
  const labels = {note:'Note', sticky:'Sticky note', frame:'Frame', rectangle:'Rectangle',
    ellipse:'Ellipse', arrow:'Arrow', file:'File', graph:'Graph'};
  const sizes = {note:[320,230], sticky:[240,160], frame:[540,340], rectangle:[220,125],
    ellipse:[200,125], arrow:[20,20], file:[260,190], graph:[380,365]};
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const svg = (tag) => document.createElementNS('http://www.w3.org/2000/svg', tag);
  const makeButton = (label, callback) => button(label, callback, 'board-button');
  const iconPaths = {
    note:'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h6',
    sticky:'M4 4h16v11l-5 5H4z M20 15h-5v5 M8 8h8 M8 12h5',
    frame:'M4 4h3 M10 4h4 M17 4h3 M20 4v3 M20 10v4 M20 17v3 M20 20h-3 M14 20h-4 M7 20H4 M4 20v-3 M4 14v-4 M4 7V4',
    rectangle:'M4 6h16v12H4z',
    ellipse:'M4 12a8 5.5 0 1 0 16 0 8 5.5 0 1 0-16 0z',
    arrow:'M4 19 19 4 M12 4h7v7',
    graph:'M12 4H6l5 8-5 8h8 M15 16l5-5 M15 11l5 5',
    file:'M9 7v9a3 3 0 0 0 6 0V6a5 5 0 0 0-10 0v10a7 7 0 0 0 14 0V8',
    undo:'M9 5 4 10l5 5 M4 10h10a5 5 0 1 1 0 10',
    redo:'M15 5l5 5-5 5 M20 10H10a5 5 0 1 0 0 10',
    multi:'M3 3h12v12H3z M18 9h3v12H9v-3',
    ask:'M20 4H4v13h4v4l5-4h7z M8 9h8 M8 13h5',
    delete:'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v7 M14 10v7',
    edit:'M4 16 16 4l4 4L8 20H4z M14 6l4 4'
  };
  function iconButton(name,label,action,iconOnly = false) {
    const control = makeButton('',action);
    const icon = svg('svg');
    icon.setAttribute('viewBox','0 0 24 24');
    icon.setAttribute('aria-hidden','true');
    const path = svg('path');
    path.setAttribute('d',iconPaths[name]);
    icon.append(path);
    control.append(icon);
    if (!iconOnly) control.append(element('span','board-tool-label',label));
    control.title = label;
    control.setAttribute('aria-label',label);
    return control;
  }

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
      this.camera = {x:0,y:0,scale:1};
      this.plotValues = new Map();
      this.generation = 0;
      this.arrowStart = null;
      this.multi = false;

      const toolbar = element('div', 'board-toolbar');
      toolbar.setAttribute('aria-label', 'Whiteboard tools');
      const addTools = element('div','board-tools-add');
      addTools.setAttribute('role','group');
      addTools.setAttribute('aria-label','Add to the whiteboard');
      this.addButtons = Object.keys(labels).map(kind => iconButton(kind,labels[kind],() => this.useTool(kind)));
      this.arrowButton = this.addButtons[Object.keys(labels).indexOf('arrow')];
      const historyTools = element('div','board-tools-history');
      this.undoButton = iconButton('undo','Undo',() => this.history(false),true);
      this.redoButton = iconButton('redo','Redo',() => this.history(true),true);
      addTools.append(...this.addButtons);
      historyTools.append(this.undoButton,this.redoButton);
      toolbar.append(addTools,historyTools);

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
      this.arrowHint = element('div','board-arrow-hint');
      this.arrowHint.hidden = true;
      this.arrowStep = element('span');
      this.arrowStep.setAttribute('role','status');
      this.arrowHint.append(this.arrowStep,makeButton('Cancel',() => this.cancelArrow()));
      this.viewport.append(this.empty,this.arrowHint);

      const footer = element('div', 'board-footer');
      this.status = element('span', 'board-status');
      this.status.setAttribute('role','status');
      this.askButton = iconButton('ask','Ask Socra',async () => {
        if (await this.finishEdit()) this.onAsk();
      });
      this.deleteButton = iconButton('delete','Delete selected items',() => this.deleteSelection(),true);
      this.selectButton = iconButton('multi','Multi-select',async () => {
        if (!await this.finishEdit()) return;
        this.arrowStart = null;
        this.multi = !this.multi;
        this.syncSelection();
      });
      const selectionTools = element('div','board-tools-selection');
      selectionTools.append(this.selectButton,this.askButton,this.deleteButton);
      toolbar.append(selectionTools);
      const zoom = element('div', 'board-zoom');
      const zoomOut = makeButton('−', () => this.zoom(0.8));
      const zoomIn = makeButton('+', () => this.zoom(1.25));
      zoomOut.setAttribute('aria-label','Zoom out');
      zoomIn.setAttribute('aria-label','Zoom in');
      this.zoomLabel = element('span');
      zoom.append(zoomOut, this.zoomLabel, zoomIn, makeButton('Fit', () => this.fit()),
        iconButton('frame','Show whole board',() => this.centerBoard(),true));
      footer.append(this.status,zoom);
      root.append(toolbar, this.viewport, footer);

      this.viewport.addEventListener('pointerdown', event => this.pan(event));
      this.viewport.addEventListener('wheel', event => {
        const zooming = event.ctrlKey || event.metaKey;
        const scrollable = event.target.closest('.board-card-body');
        if (!zooming && scrollable && scrollable.scrollHeight > scrollable.clientHeight) return;
        if (event.target.closest('input[type="range"], input[type="number"]')) return;
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.viewport.clientHeight : 1;
        if (zooming) {
          const step = clamp(event.deltaY * unit,-72,72);
          this.zoom(Math.exp(-step * 0.00165),event.clientX,event.clientY);
        } else {
          this.overview = false;
          this.camera.x -= event.deltaX * unit;
          this.camera.y -= event.deltaY * unit;
          this.positionCamera();
        }
      }, {passive:false});
      this.viewport.addEventListener('keydown', event => this.keydown(event));
      new ResizeObserver(() => this.show()).observe(this.viewport);
      this.draw();
    }

    reset(board, files = []) {
      this.generation++;
      this.discardEditor();
      this.plotValues.clear();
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
      this.needsFit = !!board;
      this.overview = true;
      this.camera = {x:0,y:0,scale:1};
      this.draw();
    }

    async refresh(fit = false) {
      if (!this.board) return;
      if (this.busy || this.editing) { this.refreshPending = true; return; }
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
      } else if (this.overview) this.centerBoard();
      else this.positionCamera();
    }

    active() { return [...this.items.values()].filter(item => !item.deleted); }

    draft(kind, overrides = {}, pending = []) {
      const [width,height] = sizes[kind];
      const {x,y,scale} = this.camera;
      const [left,top] = [clamp(Math.round((this.viewport.clientWidth/2-x)/scale-width/2),0,canvasWidth-width),
        clamp(Math.round((this.viewport.clientHeight/2-y)/scale-height/2),0,canvasHeight-height)];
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
          if (this.refreshPending && !this.editing) {
            this.refreshPending = false;
            this.refresh();
          }
        }
      }
    }

    async history(redo) {
      if (!await this.finishEdit()) return;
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
      if (this.arrowStart !== null) {
        if (this.items.get(id)?.kind === 'arrow') return;
        if (!this.arrowStart) this.arrowStart = id;
        else if (this.arrowStart !== id) {
          const source_id = this.arrowStart;
          this.arrowStart = null;
          this.commit([this.draft('arrow',{source_id,target_id:id})]);
        }
      } else {
        if (!multiple) this.selected.clear();
        if (multiple && this.selected.has(id)) this.selected.delete(id);
        else this.selected.add(id);
      }
      this.syncSelection();
    }

    async useTool(kind) {
      if (!await this.finishEdit() || this.busy || this.loading || !this.board) return;
      if (kind === 'arrow') {
        if (this.arrowStart !== null) this.cancelArrow();
        else if (this.active().filter(item => item.kind !== 'arrow').length < 2) {
          this.report('Add two cards to connect with an arrow.');
        } else {
          this.selected.clear();
          this.multi = false;
          this.arrowStart = '';
          this.syncSelection();
        }
        return;
      }
      this.cancelArrow();
      if (kind === 'file') { this.onFiles(); return; }
      const graph = kind === 'graph' ? {...plotDefaults,title:'Graph',expression:'x^2'} : null;
      const item = this.draft(kind,{graph});
      const generation = this.generation;
      if (!await this.commit([item]) || generation !== this.generation) return;
      this.focusItem(item.id);
      this.edit(this.items.get(item.id));
    }

    cancelArrow() {
      if (this.arrowStart === null) return;
      this.arrowStart = null;
      this.syncSelection();
    }

    async deleteSelection() {
      if (!await this.finishEdit()) return;
      const ids = new Set(this.selected);
      const removed = this.active().filter(item => ids.has(item.id) ||
        (item.kind === 'arrow' && (ids.has(item.source_id) || ids.has(item.target_id))));
      this.commit(removed.map(item => ({...item,deleted:true})));
    }

    async addFiles(files) {
      if (!await this.finishEdit() || !this.board) return false;
      const cards = [];
      for (const file of files) this.files.set(file.id, file);
      for (const file of files) cards.push(this.draft('file',{asset_id:file.id,title:file.name},cards));
      return await this.commit(cards);
    }

    async addPlot(plot) {
      if (!await this.finishEdit() || !this.board || !validPlot(plot)) return;
      const item = this.draft('graph',{title:plot.title || 'Function plot',graph:plot});
      if (await this.commit([item])) this.focusItem(item.id);
    }

    async edit(item,{rename = false} = {}) {
      if (!item || item.assistant || ['file','arrow'].includes(item.kind) || this.editing?.id === item.id) return;
      const generation = this.generation;
      if (this.editing && !await this.finishEdit()) return;
      if (this.busy || this.loading || generation !== this.generation) return;
      item = this.items.get(item.id);
      const card = this.nodes.get(item?.id);
      if (!card || item.deleted) return;
      this.select(item.id);

      const body = card.querySelector('.board-card-body');
      const header = card.querySelector('.board-card-head');
      const title = element('input','board-inline-title');
      title.value = item.title;
      title.maxLength = 200;
      title.placeholder = labels[item.kind];
      title.setAttribute('aria-label',labels[item.kind] + ' title');
      const done = makeButton('Done',() => this.finishEdit(false,true));
      done.classList.add('board-primary');
      header.replaceChildren(title,done);
      const form = element('div','board-inline-form');
      const status = element('span','board-inline-status');
      status.setAttribute('role','status');
      const edit = {id:item.id,card,status,done,read:() => ({
        title:title.value.trim() || labels[item.kind]
      })};
      this.editing = edit;
      card.classList.add('is-editing');
      body.removeAttribute('tabindex');
      body.removeAttribute('aria-label');
      body.classList.remove('message-bubble');
      body.replaceChildren(form,status);
      const readTitle = edit.read;
      let focus = title;

      if (item.kind === 'note' || item.kind === 'sticky') {
        focus = this.editMarkdown(item,form,edit,rename);
      } else if (item.kind === 'graph') {
        focus = this.editGraph(item,form,edit,readTitle);
      }
      if (item.kind === 'note' || item.kind === 'sticky') {
        edit.read = () => ({...readTitle(),body:edit.readMarkdown()});
      }
      const editEvents = new AbortController();
      const {signal} = editEvents;
      let saveTimer;
      const saveAfterFocusChange = () => {
        clearTimeout(saveTimer);
        // Let the browser complete the focus transition before making the editor inert.
        saveTimer = setTimeout(() => {
          if (this.editing === edit) this.finishEdit();
        },0);
      };
      edit.stopListening = () => {
        editEvents.abort();
        clearTimeout(saveTimer);
      };
      card.addEventListener('keydown',event => {
        if (this.editing !== edit) return;
        if (event.key === 'Escape' && edit.closeFormatting?.()) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey || event.target===title ||
            event.target === edit.expression))) {
          event.stopPropagation();
          event.preventDefault();
          this.finishEdit(event.key === 'Escape',true);
        }
      },{capture:true,signal});
      card.addEventListener('focusout',event => {
        if (event.relatedTarget && !card.contains(event.relatedTarget)) saveAfterFocusChange();
      },{signal});
      document.addEventListener('pointerdown',event => {
        if (event.button === 0 && !card.contains(event.target)) saveAfterFocusChange();
      },{capture:true,signal});
      (rename ? title : focus).focus({preventScroll:true});
      if (rename || focus === title || focus === edit.expression) (rename ? title : focus).select();
    }

    editMarkdown(item,form,edit,rename) {
      const toolbar = document.getElementById('board-note-tools').content.firstElementChild.cloneNode(true);
      const host = element('div','board-inline-code');
      const fallback = element('textarea','board-inline-text');
      fallback.value = item.body;
      fallback.setAttribute('aria-label',labels[item.kind] + ' Markdown');
      fallback.placeholder = 'Write a note…';
      fallback.addEventListener('keydown',event => {
        const marker = {b:'**',i:'*'}[event.key.toLowerCase()];
        if (!marker || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
        event.preventDefault();
        MarkdownEditor.toggleTextarea(fallback,marker);
      });
      form.append(toolbar,host,fallback);
      const editor = new MarkdownEditor(host,{content:item.body});
      edit.readMarkdown = () => fallback.isConnected ? fallback.value : editor.getContent();
      edit.dispose = () => editor.destroy();
      const trigger = toolbar.querySelector('.board-format-trigger');
      const options = toolbar.querySelector('.board-format-options');
      const positionOptions = () => {
        const bounds = trigger.getBoundingClientRect();
        const left = clamp(bounds.left,8,Math.max(8,window.innerWidth-options.offsetWidth-8));
        const above = bounds.bottom+5+options.offsetHeight > window.innerHeight-8;
        options.style.left = left + 'px';
        options.style.top = Math.max(8,above ? bounds.top-options.offsetHeight-5 : bounds.bottom+5) + 'px';
      };
      options.addEventListener('toggle',event => {
        if (event.newState === 'open') positionOptions();
      });
      edit.closeFormatting = () => {
        if (!options.matches(':popover-open')) return false;
        options.hidePopover();
        trigger.focus({preventScroll:true});
        return true;
      };
      toolbar.addEventListener('pointerdown',event => {
        if (event.target.closest('button[data-format]')) event.preventDefault();
      });
      toolbar.addEventListener('click',event => {
        const format = event.target.closest('[data-format]')?.dataset.format;
        if (!format) return;
        if (options.matches(':popover-open')) options.hidePopover();
        editor.insertFormatting(format);
      });
      const heading = options.querySelector('select');
      heading.onchange = () => {
        if (heading.value) {
          options.hidePopover();
          editor.insertHeading(Number(heading.value));
        }
        heading.value = '';
      };
      host.hidden = toolbar.hidden = true;
      editor.ready.then(async () => {
        if (this.editing !== edit) return;
        await editor.setContent(fallback.value);
        if (this.editing !== edit) return;
        const active = document.activeElement === fallback;
        fallback.remove();
        host.hidden = toolbar.hidden = false;
        const input = host.querySelector('.cm-content');
        input?.setAttribute('aria-label',labels[item.kind] + ' Markdown');
        if (active && !rename) input?.focus({preventScroll:true});
      }).catch(() => {});
      return fallback;
    }

    editGraph(item,form,edit,readTitle) {
      const plot = {...plotDefaults,...item.graph};
      if (!this.plotValues.has(item.id)) this.plotValues.set(item.id,{});
      const field = (container,labelText,value,type = 'text') => {
        const label = element('label','board-graph-field',labelText);
        const input = element('input');
        input.type = type;
        input.value = value;
        if (type === 'number') input.step = 'any';
        label.append(input);
        container.append(label);
        return input;
      };
      const expression = field(form,'Equation',plot.expression);
      expression.placeholder = 'a sin(bx+c)+d';
      expression.spellcheck = false;
      edit.expression = expression;
      form.append(element('p','board-graph-help','Use letters like a, m or k to add sliders.'));
      const settings = element('details','board-graph-settings');
      settings.append(element('summary','','Axes'));
      const axisFields = element('div','board-graph-axis-fields');
      const fields = {};
      for (const axis of ['x','y']) {
        for (const [key,label] of [['Min',' min'],['Max',' max'],['Label',' label']]) {
          const name = axis + key;
          fields[name] = field(axisFields,axis + label,plot[name],key === 'Label' ? 'text' : 'number');
          if (key === 'Label') fields[name].maxLength = 40;
        }
      }
      settings.append(axisFields);
      form.append(settings);
      const preview = element('div','board-graph-preview');
      form.append(preview);

      edit.read = () => {
        const {title} = readTitle();
        const graph = {title,expression:normalizeExpression(expression.value)};
        for (const [key,input] of Object.entries(fields)) {
          graph[key] = key.endsWith('Label') ? input.value.trim() : input.valueAsNumber;
        }
        return {title,graph};
      };
      const renderPreview = () => {
        const {graph} = edit.read();
        preview.replaceChildren(validPlot(graph) ? plotCard(graph,{titleVisible:false,values:this.plotValues.get(item.id)}) :
          element('p','board-graph-help','Enter a valid equation and increasing axis limits.'));
      };
      let timer;
      for (const input of [expression,...Object.values(fields)]) {
        input.addEventListener('input',() => {
          clearTimeout(timer);
          timer = setTimeout(renderPreview,160);
        });
      }
      edit.dispose = () => clearTimeout(timer);
      renderPreview();
      return expression;
    }

    discardEditor() {
      const edit = this.editing;
      this.editing = null;
      edit?.stopListening?.();
      edit?.dispose?.();
    }

    async finishEdit(cancel = false,restoreFocus = false) {
      const edit = this.editing;
      if (!edit) return true;
      if (edit.saving) return await edit.saving;
      const item = this.items.get(edit.id);
      const changes = cancel ? {} : edit.read();
      if (changes.graph && !validPlot(changes.graph)) {
        edit.status.textContent = 'Check the equation and axis limits before saving.';
        return false;
      }
      const close = () => {
        if (this.editing !== edit) return;
        const active = document.activeElement;
        const shouldRestore = restoreFocus && (active === document.body || edit.card.contains(active));
        this.discardEditor();
        this.draw();
        if (shouldRestore) this.nodes.get(edit.id)?.querySelector('.board-card-grip')?.focus({preventScroll:true});
        if (this.refreshPending) {
          this.refreshPending = false;
          this.refresh();
        }
      };
      if (Object.keys(changes).every(key => JSON.stringify(changes[key]) === JSON.stringify(item[key]))) {
        close();
        return true;
      }
      edit.done.disabled = true;
      edit.status.textContent = 'Saving…';
      edit.card.inert = true;
      edit.saving = this.commit([{...item,...changes}]);
      const saved = await edit.saving;
      if (saved) close();
      else if (this.editing === edit) {
        edit.saving = null;
        edit.card.inert = false;
        edit.done.disabled = false;
        edit.status.textContent = 'Could not save. Choose Done to retry.';
      }
      return saved;
    }

    draw() {
      const previous = document.activeElement;
      const focusedId = previous?.closest('.board-card')?.dataset.itemId;
      const focusSelector = previous?.classList.contains('board-resize') ? '.board-resize' : '.board-card-grip';
      const editingCard = this.editing?.card;
      for (const node of this.nodes.values()) if (node !== editingCard) node.remove();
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
          if (editingCard?.dataset.itemId === item.id) this.nodes.set(item.id,editingCard);
          else this.drawCard(item);
          if (item.anchor_id) this.drawWire(item,true);
        }
      }
      this.empty.hidden = this.loading || this.active().length > 0 || !this.board;
      this.syncSelection();
      this.positionCamera();
      if (focusedId && !previous.isConnected) this.nodes.get(focusedId)?.querySelector(focusSelector)?.focus({preventScroll:true});
    }

    drawCard(item) {
      const card = element('article','board-card board-kind-' + item.kind);
      if (item.assistant) card.classList.add('board-assistant');
      card.dataset.itemId = item.id;
      const header = element('div','board-card-head');
      const grip = button('', event => {
        if (!event.detail) this.select(item.id,expandSelection(event) || this.multi);
      }, 'board-card-grip');
      const gripDots = svg('svg');
      gripDots.setAttribute('viewBox','0 0 12 16');
      gripDots.setAttribute('aria-hidden','true');
      gripDots.classList.add('board-grip-dots');
      for (const x of [4,8]) for (const y of [4,8,12]) {
        const dot = svg('circle');
        dot.setAttribute('cx',x);
        dot.setAttribute('cy',y);
        dot.setAttribute('r',1.2);
        gripDots.append(dot);
      }
      grip.append(gripDots,element('span','board-card-title',item.title || labels[item.kind]));
      grip.title = 'Drag to move';
      grip.setAttribute('aria-label',(item.title || labels[item.kind]) + ', ' + labels[item.kind]);
      grip.addEventListener('pointerdown',event => this.move(event,item));
      grip.addEventListener('dblclick',() => {
        if (this.arrowStart === null && !this.multi) this.edit(item,{rename:true});
      });
      header.append(grip);
      if (!item.assistant && ['graph','frame','rectangle','ellipse'].includes(item.kind)) {
        const control = iconButton('edit','Edit ' + (item.title || labels[item.kind]),() => this.edit(item),true);
        control.classList.add('board-card-action');
        header.append(control);
      }
      card.append(header);
      const body = element('div','board-card-body');
      if (item.kind === 'note' || item.kind === 'sticky') {
        body.classList.add('message-bubble');
        if (item.body) this.renderMarkdown(body,item.body);
        else body.append(element('span','board-card-empty','Click to write'));
        if (!item.assistant) {
          body.classList.add('board-writable');
          body.tabIndex = 0;
          body.setAttribute('aria-label','Edit ' + (item.title || labels[item.kind]));
          body.addEventListener('click',event => {
            if (this.multi || expandSelection(event) || event.target.closest('button,a') || window.getSelection()?.toString()) return;
            event.stopPropagation();
            this.edit(item);
          });
          body.addEventListener('keydown',event => {
            if (event.target !== body || !['Enter',' '].includes(event.key)) return;
            event.preventDefault();
            event.stopPropagation();
            if (this.multi || this.arrowStart !== null || expandSelection(event)) this.select(item.id,true);
            else this.edit(item);
          });
        }
      }
      if (item.kind === 'graph' && validPlot(item.graph)) {
        if (!this.plotValues.has(item.id)) this.plotValues.set(item.id,{});
        body.append(plotCard(item.graph,{titleVisible:false,values:this.plotValues.get(item.id)}));
      }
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
        if (this.arrowStart === null) return;
        event.preventDefault();
        event.stopPropagation();
        this.select(item.id);
      },{capture:true});
      card.addEventListener('click',event => {
        if (card.classList.contains('is-editing') || event.defaultPrevented ||
            event.target.closest('button, a, input, .socra-plot') || window.getSelection()?.toString()) return;
        this.select(item.id,expandSelection(event) || this.multi);
      });
      const resize = button('', () => {}, 'board-resize');
      resize.setAttribute('aria-label','Resize ' + (item.title || labels[item.kind]));
      resize.addEventListener('pointerdown',event => this.move(event,item,true));
      resize.addEventListener('keydown',event => {
        if (this.editing) return;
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
        node.classList.toggle('is-arrow-origin',id === this.arrowStart);
        const control = node.querySelector('.board-card-grip') || node;
        control.setAttribute('aria-pressed',String(this.selected.has(id)));
      }
      const isConnecting = this.arrowStart !== null;
      this.viewport.classList.toggle('is-connecting',isConnecting);
      this.arrowHint.hidden = !isConnecting;
      if (isConnecting) {
        const text = this.arrowStart ? '2 of 2 · Click a different card where the arrow should end'
          : '1 of 2 · Click the card where the arrow should start';
        if (this.arrowStep.textContent !== text) this.arrowStep.textContent = text;
      }
      this.arrowButton.setAttribute('aria-pressed',String(isConnecting));
      const count = this.selected.size;
      this.status.textContent = this.loading ? 'Loading…' : this.busy ? 'Saving…' :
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
        onEnd(next.type !== 'pointerup',next);
      };
      target.addEventListener('pointermove',move);
      target.addEventListener('pointerup',end);
      target.addEventListener('pointercancel',end);
      target.addEventListener('lostpointercapture',end);
    }

    pan(event) {
      if (event.button !== 0 && event.button !== 1) return;
      if (event.target.closest('.board-card, .board-arrow-wire, .board-arrow-hint')) return;
      const start = {...this.camera};
      let moved = false;
      this.track(event,next => {
        if (!moved && Math.hypot(next.clientX-event.clientX,next.clientY-event.clientY)<3) return;
        moved = true;
        this.overview = false;
        this.camera.x = start.x + next.clientX - event.clientX;
        this.camera.y = start.y + next.clientY - event.clientY;
        this.positionCamera();
      }, cancelled => {
        if (!cancelled && !moved && this.arrowStart === null) {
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
      if (event.button !== 0 || this.busy || this.loading || this.editing) return;
      const multi = expandSelection(event) || this.multi;
      if (this.arrowStart !== null) return;
      if (multi && !resize) { this.select(item.id,true); return; }
      if (!this.selected.has(item.id) || resize) this.select(item.id);
      if (!resize) event.currentTarget.focus({preventScroll:true});
      const moving = resize ? [item] : this.movableSelection();
      if (!moving.length) return;
      const elements = new Map(moving.map(row => [row.id,this.nodes.get(row.id)]));
      const wires = [...this.wires.querySelectorAll('line')];
      const minX = Math.min(...moving.map(row=>row.x));
      const minY = Math.min(...moving.map(row=>row.y));
      const maxX = Math.max(...moving.map(row=>row.x+row.width));
      const maxY = Math.max(...moving.map(row=>row.y+row.height));
      const scale = this.camera.scale;
      let changes = new Map();
      let frame = 0;
      let moved = false;
      let pending = event;
      const renderMove = () => {
        frame = 0;
        if (!moved && Math.hypot(pending.clientX-event.clientX,pending.clientY-event.clientY)<3) return;
        let dx = Math.round((pending.clientX-event.clientX)/scale);
        let dy = Math.round((pending.clientY-event.clientY)/scale);
        if (!resize) {
          dx = clamp(dx,-minX,canvasWidth-maxX);
          dy = clamp(dy,-minY,canvasHeight-maxY);
        }
        if (!moved && !resize) for (const node of elements.values()) node.classList.add('is-dragging');
        moved = true;
        changes = new Map(moving.map(row => [row.id,this.shift(row,dx,dy,resize)]));
        for (const [id,row] of changes) {
          const node = elements.get(id);
          if (resize) {
            node.style.width = row.width + 'px';
            node.style.height = row.height + 'px';
          } else node.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
        }
        for (const wire of wires) this.positionWire(wire,changes);
      };
      this.track(event,next => {
        pending = next;
        if (!frame) frame = requestAnimationFrame(renderMove);
      }, (cancelled,next) => {
        cancelAnimationFrame(frame);
        if (cancelled) { this.draw(); return; }
        pending = next;
        renderMove();
        const changed = [...changes.values()].filter(row => {
          const old = this.items.get(row.id);
          return row.x !== old.x || row.y !== old.y || row.width !== old.width || row.height !== old.height;
        });
        if (changed.length) {
          const generation = this.generation;
          this.commit(changed).then(saved => { if (!saved && generation === this.generation) this.draw(); });
        } else if (moved) this.draw();
        else if (!resize) this.select(item.id);
      });
    }

    keydown(event) {
      if (event.defaultPrevented || event.target.closest('input, textarea, select, [contenteditable], .board-inline-form')) return;
      if (event.key === 'Escape') {
        if (this.arrowStart !== null) { this.cancelArrow(); return; }
        this.selected.clear();
        this.syncSelection();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        this.deleteSelection();
      } else if ((event.ctrlKey || event.metaKey) && ['z','y'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        this.history(event.shiftKey || event.key.toLowerCase() === 'y');
      } else {
        if (this.editing) return;
        const delta = {ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}[event.key];
        if (!delta) return;
        event.preventDefault();
        const selected = this.movableSelection();
        if (selected.length) this.commit(selected.map(item => this.shift(item,delta[0],delta[1],false)));
        else {
          this.overview = false;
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

    minimumScale() {
      const {clientWidth:width,clientHeight:height} = this.viewport;
      if (!width || !height) return 0.06;
      return Math.max(0.06,Math.min((width-40)/canvasWidth,(height-40)/canvasHeight));
    }

    centerBoard() {
      this.overview = true;
      const scale = this.minimumScale();
      this.camera = {x:(this.viewport.clientWidth-canvasWidth*scale)/2,
        y:(this.viewport.clientHeight-canvasHeight*scale)/2,scale};
      this.positionCamera();
    }

    positionCamera() {
      const {clientWidth:width,clientHeight:height} = this.viewport;
      if (!width || !height) return;
      const scale = this.camera.scale = clamp(this.camera.scale,this.minimumScale(),2);
      const bound = (position,view,size) => {
        const gutter = Math.min(26,view/8);
        return size <= view ? (view-size)/2 : clamp(position,view-size-gutter,gutter);
      };
      const x = this.camera.x = bound(this.camera.x,width,canvasWidth*scale);
      const y = this.camera.y = bound(this.camera.y,height,canvasHeight*scale);
      this.stage.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
      this.stage.style.setProperty('--board-edge',1.5 / scale + 'px');
      this.zoomLabel.textContent = Math.round(scale*100) + '%';
    }

    zoom(factor, clientX, clientY) {
      const rect = this.viewport.getBoundingClientRect();
      const x = clientX == null ? rect.width/2 : clientX-rect.left;
      const y = clientY == null ? rect.height/2 : clientY-rect.top;
      const scale = clamp(this.camera.scale*factor,this.minimumScale(),2);
      if (scale <= this.minimumScale()) { this.centerBoard(); return; }
      this.overview = false;
      this.camera.x = x - (x-this.camera.x) * scale / this.camera.scale;
      this.camera.y = y - (y-this.camera.y) * scale / this.camera.scale;
      this.camera.scale = scale;
      this.positionCamera();
    }

    fit() {
      const items = this.active().filter(item => item.kind !== 'arrow');
      if (!items.length) { this.centerBoard(); return; }
      this.overview = false;
      const left = Math.min(...items.map(item => item.x)), top = Math.min(...items.map(item => item.y));
      const width = Math.max(...items.map(item => item.x+item.width)) - left;
      const height = Math.max(...items.map(item => item.y+item.height)) - top;
      const scale = clamp(Math.min((this.viewport.clientWidth-48)/width,(this.viewport.clientHeight-48)/height),this.minimumScale(),1);
      this.camera = {scale,x:(this.viewport.clientWidth-width*scale)/2 - left*scale,
        y:(this.viewport.clientHeight-height*scale)/2 - top*scale};
      this.positionCamera();
    }

    focusItem(id) {
      const item = this.items.get(id);
      if (!item || item.deleted) return false;
      this.select(id);
      if (item.kind !== 'arrow') {
        this.overview = false;
        const scale = clamp(Math.max(this.camera.scale,Math.min(1,(this.viewport.clientWidth-36)/item.width)),this.minimumScale(),1);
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
