(() => {
  'use strict';
  const BUCKET = 'socra-attachments';
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_CHAT_FILES = 4;
  const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const pdfBase = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/';
  let pdfLibrary;
  let graphLibrary;

  async function openPdf(source) {
    pdfLibrary ||= import(pdfBase + 'pdf.min.mjs').catch(error => { pdfLibrary = null; throw error; });
    const pdf = await pdfLibrary;
    pdf.GlobalWorkerOptions.workerSrc = pdfBase + 'pdf.worker.min.mjs';
    return pdf.getDocument({...source, isEvalSupported: false});
  }

  async function preparePdf(file) {
    let task;
    try {
      task = await openPdf({data: new Uint8Array(await file.arrayBuffer())});
      const pdf = await task.promise;
      const pages = [];
      const images = [];
      let characters = 0;
      for (let number = 1; number <= Math.min(30, pdf.numPages); number++) {
        const page = await pdf.getPage(number);
        const textContent = await page.getTextContent();
        const text = textContent.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim();
        if (text) {
          const excerpt = text.slice(0, Math.min(3600, 18000 - characters));
          if (excerpt) pages.push({number, text:excerpt});
          characters += excerpt.length;
        }
        if (text.length < 40 && images.length < 4) {
          const natural = page.getViewport({scale:1});
          const viewport = page.getViewport({scale:Math.min(2, 1280 / Math.max(natural.width, natural.height))});
          const canvas = element('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({canvas, viewport}).promise;
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
          if (blob) images.push({number, blob});
        }
      }
      return {context:{pageCount:pdf.numPages, pages, scans:images.map(image => image.number)}, images};
    } catch {
      return {context:null, images:[]};
    } finally {
      await task?.destroy().catch(() => {});
    }
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(label, action, className) {
    const node = element('button', className, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function fileMime(file) {
    if (imageTypes.includes(file.type) || file.type === 'application/pdf') return file.type;
    if (/\.(txt|md|csv)$/i.test(file.name)) return 'text/plain';
    if (!file.type && /\.pdf$/i.test(file.name)) return 'application/pdf';
    throw new Error('Choose a PNG, JPEG, WebP, GIF, PDF, TXT, Markdown, or CSV file.');
  }

  class SocraAssets {
    constructor(sb, userId) {
      this.sb = sb;
      this.userId = userId;
      this.urls = new Map();
    }

    validate(file) {
      if (!file.size || file.size > MAX_FILE_BYTES) throw new Error('Choose a file between 1 byte and 10 MB.');
      return fileMime(file);
    }

    path(asset, page) {
      return [this.userId, asset.chat_id, page ? asset.id + '-p' + page + '.jpg' : asset.id].join('/');
    }

    async upload(chatId, file) {
      const mime = this.validate(file);
      const pdf = mime === 'application/pdf' ? await preparePdf(file) : null;
      const asset = {
        id: crypto.randomUUID(), chat_id: chatId, name: file.name.slice(0, 200) || 'Attachment',
        mime, size_bytes: file.size, pdf_context: pdf?.context || null
      };
      const bucket = this.sb.storage.from(BUCKET);
      const paths = [];
      try {
        const files = [{path:this.path(asset), blob:file, mime},
          ...(pdf?.images || []).map(({number, blob}) => ({path:this.path(asset, number), blob, mime:'image/jpeg'}))];
        for (const file of files) {
          const {error} = await bucket.upload(file.path, file.blob, {contentType:file.mime});
          if (error) throw error;
          paths.push(file.path);
        }
        const {error} = await this.sb.from('socra_assets').insert(asset);
        if (error) throw error;
      } catch {
        if (paths.length) await bucket.remove(paths);
        throw new Error('Could not upload ' + asset.name + '.');
      }
      return asset;
    }

    async list(chatId) {
      const files = [];
      for (let start = 0;; start += 200) {
        const {data, error} = await this.sb.from('socra_assets')
          .select('id,chat_id,name,mime,size_bytes,pdf_context').eq('chat_id', chatId).order('id').range(start, start + 199);
        if (error) throw error;
        files.push(...data);
        if (data.length < 200) return files;
      }
    }

    async removeFiles(assets) {
      const bucket = this.sb.storage.from(BUCKET);
      const paths = assets.flatMap(asset => [this.path(asset),
        ...(asset.pdf_context?.scans || []).map(page => this.path(asset, page))]);
      for (let index = 0; index < paths.length; index += 100) {
        const {error} = await bucket.remove(paths.slice(index, index + 100));
        if (error) throw error;
      }
      for (const asset of assets) this.urls.delete(asset.id);
    }

    url(asset) {
      const cached = this.urls.get(asset.id);
      if (cached && cached.expires > Date.now()) return cached.promise;
      const promise = this.sb.storage.from(BUCKET).createSignedUrl(this.path(asset), 600).then(({data, error}) => {
        if (error || !data?.signedUrl) throw new Error('This attachment could not be opened.');
        return data.signedUrl;
      }).catch(error => {
        this.urls.delete(asset.id);
        throw error;
      });
      this.urls.set(asset.id, {promise, expires: Date.now() + 540000});
      return promise;
    }

    thumbnail(asset) {
      const image = element('img', 'socra-file-thumb');
      image.alt = '';
      image.loading = 'lazy';
      this.url(asset).then(url => { image.src = url; }).catch(() => { image.hidden = true; });
      return image;
    }

    chip(asset) {
      const node = button('', () => previewAttachment(this, asset), 'socra-file-chip');
      if (imageTypes.includes(asset.mime)) node.append(this.thumbnail(asset));
      else node.append(element('span', 'socra-file-type', asset.mime === 'application/pdf' ? 'PDF' : 'TXT'));
      node.append(element('span', 'socra-file-name', asset.name));
      node.title = 'Preview ' + asset.name;
      return node;
    }
  }

  function mediaDialog(title) {
    document.querySelector('#socra-media-dialog')?.close();
    const dialog = element('dialog', 'board-dialog board-media-dialog');
    dialog.id = 'socra-media-dialog';
    dialog.setAttribute('aria-label', title);
    const header = element('header');
    header.append(element('h2', '', title), button('×', () => dialog.close()));
    header.lastChild.setAttribute('aria-label', 'Close preview');
    const content = element('div', 'board-media-content');
    const footer = element('footer');
    dialog.append(header, content, footer);
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    document.body.append(dialog);
    dialog.showModal();
    return {dialog, content, footer};
  }

  async function previewAttachment(assets, asset) {
    const {dialog, content, footer} = mediaDialog(asset.name);
    content.textContent = 'Loading preview…';
    let pdfTask;
    dialog.addEventListener('close', () => { pdfTask?.destroy().catch(() => {}); }, {once:true});
    try {
      const url = await assets.url(asset);
      if (!dialog.open) return;
      const link = element('a', 'board-button', 'Open file');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      footer.append(link);
      if (asset.mime === 'application/pdf') {
        const info = asset.pdf_context;
        const included = new Set([...(info?.pages || []).map(page => page.number),...(info?.scans || [])]).size;
        const readiness = info
          ? 'Socra can read ' + included + ' of ' + info.pageCount + ' pages' + (info.scans.length ? ', including ' + info.scans.length + ' via vision.' : '.')
          : 'Socra will try to extract text when you share this PDF.';
        footer.append(element('span','board-readiness',readiness));
        pdfTask = await openPdf({url});
        if (!dialog.open) { await pdfTask.destroy(); return; }
        const file = await pdfTask.promise;
        if (!dialog.open) return;
        const canvas = element('canvas', 'board-pdf-page');
        const pageLabel = element('span', '', '');
        let pageNumber = 1;
        const previous = button('Previous', () => { pageNumber -= 1; drawPage(); });
        const next = button('Next', () => { pageNumber += 1; drawPage(); });
        const drawPage = async () => {
          previous.disabled = next.disabled = true;
          try {
            const page = await file.getPage(pageNumber);
            if (!dialog.open) return;
            const natural = page.getViewport({scale:1});
            const scale = Math.min(1.8, Math.max(0.3, (content.clientWidth - 32) / natural.width));
            const viewport = page.getViewport({scale});
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            await page.render({canvas, viewport}).promise;
            pageLabel.textContent = pageNumber + ' / ' + file.numPages;
          } catch {
            if (dialog.open) pageLabel.textContent = 'Page unavailable';
          } finally {
            previous.disabled = pageNumber <= 1;
            next.disabled = pageNumber >= file.numPages;
          }
        };
        content.replaceChildren(canvas);
        footer.prepend(previous, pageLabel, next);
        await drawPage();
      } else if (imageTypes.includes(asset.mime)) {
        const image = element('img');
        image.alt = asset.name;
        image.src = url;
        content.replaceChildren(image);
      } else {
        const response = await fetch(url);
        if (!response.ok) throw new Error('File unavailable');
        const value = await response.text();
        content.replaceChildren(element('pre', '', value.slice(0, 60000)));
      }
    } catch {
      if (dialog.open) content.textContent = 'Preview unavailable. Use Open file to view the original.';
    }
  }

  const functions = {
    sin:'\\sin', cos:'\\cos', tan:'\\tan', asin:'\\arcsin', acos:'\\arccos', atan:'\\arctan',
    sqrt:'\\sqrt', abs:'\\left|', exp:'\\exp', log:'\\log', ln:'\\ln', floor:'\\lfloor', ceil:'\\lceil'
  };
  const parameters = {
    a:{min:-5,max:5,initial:1}, b:{min:-5,max:5,initial:1},
    c:{min:-6.3,max:6.3,initial:0}, d:{min:-5,max:5,initial:0},
    h:{min:-5,max:5,initial:0}, k:{min:-5,max:5,initial:0}
  };
  const defaults = {xMin:-6.3,xMax:6.3,yMin:-5,yMax:5,xLabel:'x',yLabel:'y'};
  const owns = (object,key) => Object.hasOwn(object,key);

  function normalizeExpression(input) {
    if (typeof input !== 'string' || input.length > 120) return '';
    const source = input.trim().toLowerCase().replace(/^(?:y|[a-wz]\s*\(\s*x\s*\))\s*=\s*/,'')
      .replaceAll('π','pi').replace(/[×·]/g,'*').replaceAll('−','-');
    if (!source || /[^a-z\d.+\-*/^()\s]/.test(source)) return '';
    const parts = source.match(/[a-z]+|(?:\d+\.?\d*|\.\d+)|[+\-*/^()]/g) || [];
    if (parts.join('') !== source.replace(/\s/g,'')) return '';
    const tokens = parts.flatMap(token => /^[a-xz]{2}$/.test(token) && token !== 'pi' ? [...token] : [token]);
    if (parameterNames(tokens.join(' ')).length > 6) return '';
    let depth = 0;
    let previous = '';
    let expression = '';
    const value = token => /^(?:\d|\.\d|[a-xz]$|pi$|e$)/.test(token);
    const complete = token => token === ')' || value(token);
    for (const token of tokens) {
      const fn = owns(functions,token);
      if (!value(token) && !fn && !/^[()+\-*/^]$/.test(token)) return '';
      if (owns(functions,previous) && token !== '(') return '';
      if (complete(previous) && (value(token) || token === '(' || fn)) {
        if (/^[\d.]/.test(previous) && /^[\d.]/.test(token)) return '';
        expression += '*';
      }
      if (token === '(') depth++;
      if (token === ')' && (--depth < 0 || !complete(previous))) return '';
      if (/^[*/^]$/.test(token) && !complete(previous)) return '';
      expression += token;
      previous = token;
    }
    return !depth && complete(previous) && expression.length <= 120 ? expression : '';
  }

  function parameterNames(expression) {
    return [...new Set((expression.match(/[a-z]+/g) || []).filter(token => /^[a-wz]$/.test(token) && token !== 'e'))];
  }

  function validPlot(plot) {
    return !!(plot && normalizeExpression(plot.expression) &&
      [plot.xMin,plot.xMax,plot.yMin,plot.yMax].every(value => Number.isFinite(value) && Math.abs(value) <= 10000) &&
      plot.xMax - plot.xMin >= 0.001 && plot.yMax - plot.yMin >= 0.001);
  }

  function equationText(expression) {
    return 'y = ' + expression
      .replace(/(sqrt|abs|floor|ceil)\(([^()]*)\)/g, (_,name,arg) => ({
        sqrt:'\\sqrt{' + arg + '}', abs:'\\left|' + arg + '\\right|',
        floor:'\\lfloor ' + arg + '\\rfloor', ceil:'\\lceil ' + arg + '\\rceil'
      })[name])
      .replace(/[a-z]+/g, (word,offset,source) => {
        if (source[offset-1] === '\\') return word;
        return word === 'pi' ? '\\pi ' : owns(functions,word) ? functions[word] + ' ' : word;
      })
      .replace(/\^(\d*\.?\d+|\([^()]*\))/g,(_,power) => '^{' + power.replace(/^\(|\)$/g,'') + '}')
      .replaceAll('*','\\cdot ');
  }

  function plotCard(plot, {titleVisible = true, values = {}, onLayout} = {}) {
    const node = element('section', 'socra-plot');
    if (titleVisible) node.append(element('strong', '', plot.title || 'Function plot'));
    const expression = normalizeExpression(plot.expression);
    const equation = element('div','socra-plot-equation');
    if (window.katex && expression) {
      katex.render(equationText(expression),equation,{throwOnError:false,trust:false});
    } else equation.textContent = 'y = ' + plot.expression;
    const target = element('div','socra-plot-target','Loading graph…');
    target.setAttribute('role','img');
    target.setAttribute('aria-label','Graph of y = ' + plot.expression);
    node.append(equation,target);
    const scope = {e:Math.E,pi:Math.PI};
    const sliders = element('div','socra-plot-sliders');
    for (const name of parameterNames(expression)) {
      const {min,max,initial} = parameters[name] || {min:-5,max:5,initial:1};
      const label = element('label','socra-plot-slider');
      const variable = element('span','socra-plot-variable',name);
      const slider = element('input');
      slider.type = 'range';
      slider.min = min;
      slider.max = max;
      slider.step = '0.1';
      slider.value = values[name] ?? initial;
      slider.setAttribute('aria-label','Parameter ' + name);
      scope[name] = Number(slider.value);
      const value = element('output','',slider.value);
      slider.addEventListener('input',() => {
        scope[name] = values[name] = Number(slider.value);
        value.textContent = slider.value;
        schedule();
      });
      label.append(variable,slider,value);
      sliders.append(label);
    }
    if (sliders.childElementCount) node.append(sliders);
    let render, frame;
    function schedule() {
      if (render && !frame) frame = requestAnimationFrame(() => { frame = null; render(); });
    }
    queueMicrotask(async () => {
      if (!node.isConnected) return;
      try {
        if (!validPlot(plot)) throw new Error('Invalid graph');
        graphLibrary ||= import('https://esm.sh/function-plot@1.26.0?bundle')
          .then(module => module.default).catch(error => { graphLibrary = null; throw error; });
        const draw = await graphLibrary;
        if (!node.isConnected) return;
        const options = {
          target, disableZoom:true, grid:true,
          xAxis:{domain:[plot.xMin,plot.xMax],label:plot.xLabel || 'x'},
          yAxis:{domain:[plot.yMin,plot.yMax],label:plot.yLabel || 'y'},
          data:[{fn:expression,scope,graphType:'polyline',nSamples:240}]
        };
        let pending = true;
        render = () => {
          if (!node.isConnected || !target.clientWidth) return;
          try {
            const width = target.clientWidth;
            if (pending) target.replaceChildren();
            options.width = width;
            options.height = Math.round(Math.max(125,Math.min(width * 0.57,285)));
            draw(options);
            if (pending) onLayout?.();
            pending = false;
          } catch {
            target.textContent = 'This equation could not be plotted.';
          }
        };
        let previousWidth;
        const observer = new ResizeObserver(() => {
          if (!node.isConnected) { observer.disconnect(); return; }
          if (target.clientWidth !== previousWidth) {
            previousWidth = target.clientWidth;
            schedule();
          }
        });
        observer.observe(target);
        schedule();
      } catch {
        target.textContent = 'This graph could not be loaded.';
      }
    });
    return node;
  }

  window.SocraAssets = SocraAssets;
  window.SocraBoardUI = {element, button, previewAttachment, plotCard, validPlot, normalizeExpression,
    plotDefaults:defaults, imageTypes, MAX_CHAT_FILES};
})();
