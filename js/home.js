const body = document.body;
const header = document.querySelector('.site-header');
const cursor = document.querySelector('.cinema-cursor');
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const finePointer = matchMedia('(any-hover: hover) and (any-pointer: fine)');
const roomForStickyScenes = matchMedia('(min-height: 551px), (orientation: portrait)');
const clamp = value => Math.max(0, Math.min(1, value));
const range = (value, from, to) => clamp((value - from) / (to - from));
const smooth = value => value * value * (3 - 2 * value);
const mix = (from, to, amount) => from + (to - from) * amount;

let toneAt = () => 'dark';
let cursorPoint;

function updateCursor() {
  if (!cursorPoint || !motion.matches || !finePointer.matches) return;
  const { x, y } = cursorPoint;
  const target = document.elementFromPoint(x, y);
  const control = target?.closest('a, button, summary');
  const opposite = header.dataset.tone === 'dark' ? 'light' : 'dark';
  let tone = toneAt(y);
  if (control?.matches('.nav-cta')) tone = opposite;
  else if (control?.matches('.pill') || target?.closest('.museum-claim')) tone = 'light';
  else if (target?.closest('.socratic, .artwork-credits')) tone = 'dark';
  cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  cursor.dataset.tone = tone;
  cursor.toggleAttribute('data-link', Boolean(control));
}

window.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || !motion.matches || !finePointer.matches) return;
  cursorPoint = { x: event.clientX, y: event.clientY };
  updateCursor();
  body.classList.add('custom-cursor');
}, { passive: true });

function hideCursor() {
  cursorPoint = undefined;
  body.classList.remove('custom-cursor');
}

document.documentElement.addEventListener('pointerleave', hideCursor);
window.addEventListener('blur', hideCursor);
motion.addEventListener('change', hideCursor);
finePointer.addEventListener('change', hideCursor);

function setupTabs() {
  const list = document.querySelector('.workspace-tabs');
  const tabs = [...list.querySelectorAll('button')];
  const panels = tabs.map(tab => document.getElementById(tab.id.replace('tab-', 'panel-')));
  let selected = -1;
  let scrollIndex = 0;

  function select(index) {
    if (selected === index) return;
    selected = index;
    tabs.forEach((tab, tabIndex) => {
      const active = index === tabIndex;
      tab.setAttribute('aria-selected', active);
      tab.tabIndex = active ? 0 : -1;
      panels[tabIndex].hidden = !active;
    });
  }

  list.setAttribute('role', 'tablist');
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panels[index].id);
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', tab.id);
    panels[index].tabIndex = 0;
    tab.addEventListener('click', () => select(index));
  });

  list.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const nextIndex = {
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      ArrowUp: (index - 1 + tabs.length) % tabs.length,
      ArrowDown: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    }[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    select(nextIndex);
    tabs[nextIndex].focus();
  });

  select(0);
  return index => {
    if (index === scrollIndex) return;
    const focused = document.activeElement;
    if ((list.contains(focused) && focused.matches(':focus-visible')) || panels.some(panel => panel.contains(focused))) return;
    scrollIndex = index;
    select(index);
  };
}

function setupStory() {
  body.classList.add('enhanced');
  const scrollTabs = setupTabs();
  const hero = document.querySelector('.hero');
  const museum = document.querySelector('.museum');
  const gallery = museum.querySelector('.gallery-frame');
  const claimPaper = gallery.querySelector('.claim-paper');
  const closeupPaper = museum.querySelector('.closeup-paper');
  const answer = document.querySelector('.answer');
  const prompt = answer.querySelector('.prompt-type');
  const lead = answer.querySelector('.answer-lead');
  const answerBody = answer.querySelector('.answer-body');
  const reflection = document.querySelector('.reflection');
  const reflectionText = reflection.querySelector('.reflection-type');
  const comparison = document.querySelector('.comparison');
  const conventional = comparison.querySelector('.conventional');
  const socratic = comparison.querySelector('.socratic');
  const workspace = document.querySelector('.workspace');
  const closing = document.querySelector('.closing');
  const sceneTransitions = [
    [museum, .42], [reflection, .38], [comparison, .42], [closing, .40]
  ].map(([chapter, duration]) => ({ scene: chapter.querySelector('.scene'), duration }));

  const question = prompt.textContent;
  const opening = lead.textContent;
  const explanation = answerBody.textContent;
  const finalThought = reflectionText.textContent;
  const thoughts = [
    'The answers are faster. Is my thinking any clearer?',
    'If AI makes every argument for me, how will I learn to challenge one?',
    'An instant answer can skip the pause where I would have noticed an assumption.'
  ];
  for (let i = thoughts.length - 1; i > 0; i--) {
    const random = Math.floor(Math.random() * (i + 1));
    [thoughts[i], thoughts[random]] = [thoughts[random], thoughts[i]];
  }

  function write(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function type(text, amount) {
    return text.slice(0, Math.floor(text.length * amount));
  }

  const reflectionSteps = [
    [0, ''], [350, ''], [1900, thoughts[0]], [2550, thoughts[0]], [3250, ''],
    [4900, thoughts[1]], [5600, thoughts[1]], [6420, ''], [8350, thoughts[2]],
    [9050, thoughts[2]], [9850, ''], [11900, finalThought]
  ];
  let reflectionStart;
  let scheduled = false;
  let paperLayout;
  let screen;
  let animateStory;

  function measure() {
    animateStory = motion.matches && roomForStickyScenes.matches;
    body.classList.toggle('motion', animateStory);
    const transform = gallery.style.transform;
    gallery.style.transform = 'none';
    const paper = claimPaper.getBoundingClientRect();
    const frame = gallery.getBoundingClientRect();
    screen = frame.height;
    const x = paper.left - frame.left + paper.width / 2;
    const y = paper.top - frame.top + paper.height / 2;
    paperLayout = {
      dx: frame.width / 2 - x,
      dy: frame.height / 2 - y,
      scale: closeupPaper.offsetWidth / paper.width
    };
    gallery.style.setProperty('--paper-x', `${x}px`);
    gallery.style.setProperty('--paper-y', `${y}px`);
    gallery.style.transform = transform;
    requestUpdate();
  }

  function css(element, property, value) {
    const string = String(value);
    if (element.style.getPropertyValue(property) !== string) element.style.setProperty(property, string);
  }

  function update(now) {
    scheduled = false;
    const museumBox = museum.getBoundingClientRect();
    const answerBox = answer.getBoundingClientRect();
    const reflectionBox = reflection.getBoundingClientRect();
    const comparisonBox = comparison.getBoundingClientRect();
    const workspaceBox = workspace.getBoundingClientRect();
    const closingBox = closing.getBoundingClientRect();
    const progress = (box, hold = 0, start = 0) => clamp((-box.top - screen * start) / Math.max(box.height - screen * (1 + hold + start), 1));
    const enters = [museumBox, reflectionBox, comparisonBox, closingBox].map((box, index) => {
      return smooth(range(-box.top, 0, screen * sceneTransitions[index].duration));
    });
    const [museumEnter, reflectionEnter, comparisonEnter, closingEnter] = enters;
    const museumProgress = progress(museumBox);
    const zoom = smooth(range(museumProgress, .27, .59));
    const closeup = smooth(range(museumProgress, .47, .62));

    toneAt = y => {
      if (y >= closingBox.top && (!animateStory || closingEnter > .5)) return 'dark';
      if (y >= workspaceBox.top || (y >= comparisonBox.top && (!animateStory || comparisonEnter > .5))) return 'light';
      if (y >= reflectionBox.top && (!animateStory || reflectionEnter > .5)) return 'dark';
      if (y >= answerBox.top) return 'light';
      if (y >= museumBox.top && (animateStory ? closeup > .47 : y > museumBox.top + screen)) return 'light';
      return 'dark';
    };
    header.dataset.tone = toneAt(header.offsetHeight / 2);
    updateCursor();

    if (!animateStory) {
      gallery.style.transform = '';
      write(prompt, question);
      write(lead, opening);
      write(answerBody, explanation);
      write(reflectionText, finalThought);
      prompt.classList.remove('typing');
      return;
    }

    sceneTransitions.forEach(({scene}, index) => {
      css(scene, '--scene-enter', enters[index]);
      scene.toggleAttribute('data-entering', enters[index] < .5);
    });
    css(hero, '--copy-visibility', 1 - range(museumEnter, .02, .43));
    css(museum, '--copy-visibility', range(museumEnter, .53, 1));
    css(answer, '--copy-visibility', 1 - range(reflectionEnter, .02, .44));
    css(reflection, '--copy-visibility', range(reflectionEnter, .53, 1) * (1 - range(comparisonEnter, .02, .44)));
    css(comparison, '--copy-visibility', range(comparisonEnter, .43, 1));
    css(workspace, '--copy-visibility', 1 - range(closingEnter, .03, .44));
    css(closing, '--copy-visibility', range(closingEnter, .53, 1));
    css(museum, '--closeup', closeup);
    css(museum, '--arrow-draw', smooth(range(museumProgress, .64, .86)));
    css(museum, '--arrow-label', range(museumProgress, .78, .88));
    const { dx, dy, scale } = paperLayout;
    gallery.style.transform = `translate3d(${dx * zoom}px, ${dy * zoom}px, 0) scale(${mix(1, scale, zoom)})`;

    const answerProgress = progress(answerBox, 1);
    const promptProgress = range(answerProgress, .02, .26);
    const streamProgress = range(answerProgress, .34, .8);
    write(prompt, type(question, promptProgress));
    prompt.classList.toggle('typing', promptProgress < 1);
    const streamIn = smooth(range(answerProgress, .27, .36));
    css(answer, '--stream-in', streamIn);
    css(answer, '--stream-rise', `${16 * (1 - streamIn)}px`);
    css(answer, '--stream-lines', 1 - range(streamProgress, .62, .94));
    write(lead, type(opening, range(streamProgress, 0, .29)));
    write(answerBody, type(explanation, range(streamProgress, .29, 1)));

    if (reflectionEnter > .15 && reflectionBox.bottom > 0) {
      reflectionStart ??= now;
      const elapsed = Math.min(reflectionSteps.at(-1)[0], Math.max(now - reflectionStart, progress(reflectionBox, 1.12, .15) * 12300));
      const end = reflectionSteps.findIndex(step => elapsed < step[0]);
      if (end < 0) {
        write(reflectionText, finalThought);
      } else {
        const [startAt, from] = reflectionSteps[end - 1];
        const [endAt, to] = reflectionSteps[end];
        const writing = to.length >= from.length;
        write(reflectionText, type(writing ? to : from, mix(from.length, to.length, range(elapsed, startAt, endAt)) / Math.max(from.length, to.length, 1)));
        requestUpdate();
      }
    } else if (reflectionEnter <= .15) {
      reflectionStart = undefined;
      write(reflectionText, '');
    }

    const collision = progress(comparisonBox, 0, .36);
    const advance = smooth(range(collision, .23, .57));
    const settle = smooth(range(collision, .57, .73));
    const mobile = comparison.offsetWidth <= 740;
    css(conventional, '--card-x', mobile ? `${-8 * (advance - settle)}px` : `${50 * (1 - advance) - 2.5 * (advance - settle)}%`);
    css(conventional, '--card-tilt', `${-1.75 * (advance - settle)}deg`);
    css(socratic, '--card-in', range(collision, .25, .39));
    css(socratic, '--card-x', `${mix(mobile ? 52 : 135, -6, advance) + 6 * settle}%`);
    css(socratic, '--card-y', `${mix(60, -5, advance) + 5 * settle}px`);
    css(socratic, '--card-tilt', `${mix(13, -2.8, advance) + 2.8 * settle}deg`);
    css(comparison, '--impact', range(collision, .50, .57) * (1 - range(collision, .57, .68)) * .9);

    const step = progress(workspaceBox, 1.2);
    scrollTabs(step < .32 ? 0 : step < .67 ? 1 : 2);
  }

  function requestUpdate() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(update);
  }

  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', measure, { passive: true });
  motion.addEventListener('change', measure);
  roomForStickyScenes.addEventListener('change', measure);
  document.fonts.ready.then(measure);
  measure();
}

if (body.classList.contains('landing')) {
  setupStory();
  function openCredits() {
    if (location.hash === '#artwork-credits') document.getElementById('artwork-credits').open = true;
  }
  openCredits();
  window.addEventListener('hashchange', openCredits);
}

const sculpture = document.querySelector('[data-sculpture]');
let modelRequested = false;
function loadSculpture() {
  if (!sculpture || modelRequested || !motion.matches || navigator.connection?.saveData) return;
  modelRequested = true;
  import('./home-sculpture.js').then(({ mountSculpture }) => mountSculpture(sculpture, motion)).catch(() => {
    // The local poster stays visible when WebGL or the CDN is unavailable.
  });
}
if (document.readyState === 'complete') loadSculpture();
else window.addEventListener('load', loadSculpture, { once: true });
motion.addEventListener('change', loadSculpture);
