import { mountCollision, mountCursor, mountFractureEmbers } from './home-effects.js';

const body = document.body;
const header = document.querySelector('.site-header');
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const roomForStickyScenes = matchMedia('(min-height: 551px), (orientation: portrait)');
const clamp = value => Math.max(0, Math.min(1, value));
const range = (value, from, to) => clamp((value - from) / (to - from));
const smooth = value => value * value * (3 - 2 * value);
const easeOut = value => 1 - (1 - value) ** 3;
const mix = (from, to, amount) => from + (to - from) * amount;

function setStyle(element, property, value) {
  const string = String(value);
  if (element.style.getPropertyValue(property) !== string) element.style.setProperty(property, string);
}

mountCursor(document.querySelector('.cinema-cursor'), motion);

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
  const galleryPhoto = gallery.querySelector('.gallery-photo img');
  const claimPaper = gallery.querySelector('.claim-paper');
  const closeupPaper = museum.querySelector('.closeup-paper');
  const questions = museum.querySelector('.questions');
  const labels = [...questions.querySelectorAll('.question')];
  const arrowsSvg = questions.querySelector('svg');
  const arrows = [...arrowsSvg.querySelectorAll('g')];
  const answer = document.querySelector('.answer');
  const prompt = answer.querySelector('.prompt-type');
  const lead = answer.querySelector('.answer-lead');
  const answerBody = answer.querySelector('.answer-body');
  const reflection = document.querySelector('.reflection');
  const reflectionText = reflection.querySelector('.reflection-type');
  const comparison = document.querySelector('.comparison');
  const conventional = comparison.querySelector('.conventional');
  const socratic = comparison.querySelector('.socratic');
  const sparks = mountCollision(comparison.querySelector('.collision-sparks'));
  const workspace = document.querySelector('.workspace');
  const closing = document.querySelector('.closing');
  const sceneTransitions = [
    [museum, .86], [reflection, .86], [comparison, .86], [closing, .82]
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

  const reflectionSteps = [];
  let thoughtTime = 700;
  for (const thought of [...thoughts, finalThought]) {
    reflectionSteps.push([thoughtTime, '']);
    thoughtTime += thought.length * 74;
    reflectionSteps.push([thoughtTime, thought]);
    thoughtTime += 1600;
    reflectionSteps.push([thoughtTime, thought]);
    if (thought === finalThought) break;
    thoughtTime += thought.length * 34 + 200;
  }

  let reflectionClock = 0;
  let lastReflectionFrame = 0;
  let strikeTime = null;
  let canStrike = true;
  let scheduled = false;
  let paperLayout;
  let screen;
  let overlap;
  let animateStory;

  function traceArrows() {
    const field = questions.getBoundingClientRect();
    const paper = closeupPaper.getBoundingClientRect();
    if (!field.width || !field.height) return;
    arrowsSvg.setAttribute('viewBox', `0 0 ${field.width} ${field.height}`);
    labels.forEach((label, index) => {
      const bounds = label.getBoundingClientRect();
      const left = index % 2 === 0;
      const upper = index < 2;
      const direction = upper ? 1 : -1;
      const side = left ? 1 : -1;
      const gap = Math.max(9, field.width * .012);
      const sx = bounds.left - field.left + bounds.width * (left ? .64 : .36);
      const sy = (upper ? bounds.bottom : bounds.top) - field.top + direction * gap;
      const tx = paper.left - field.left + paper.width * (left ? .22 : .78);
      const ty = (upper ? paper.top : paper.bottom) - field.top - direction * 5;
      const bend = ty - sy;
      const cx = tx - side * Math.max(12, Math.abs(tx - sx) * .18);
      const cy = ty - bend * .35;
      const [line, tip] = arrows[index].querySelectorAll('path');
      line.setAttribute('d', `M${sx},${sy} C${mix(sx, tx, .43)},${sy} ${cx},${cy} ${tx},${ty}`);
      const angle = Math.atan2(ty - cy, tx - cx);
      const headSize = Math.max(6, Math.min(10, field.width * .012));
      const head = rotation => [
        tx - Math.cos(angle + rotation) * headSize,
        ty - Math.sin(angle + rotation) * headSize
      ];
      tip.setAttribute('d', `M${head(.48).join(',')} L${tx},${ty} ${head(-.48).join(',')}`);
    });
  }

  function measure() {
    animateStory = motion.matches && roomForStickyScenes.matches;
    body.classList.toggle('motion', animateStory);
    overlap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--overlap'));
    const transform = gallery.style.transform;
    gallery.style.transform = 'none';
    const frame = gallery.getBoundingClientRect();
    screen = frame.height;
    traceArrows();
    if (!frame.width || !screen) return;
    const portrait = matchMedia('(max-width: 740px) and (orientation: portrait)').matches;
    const aspect = portrait ? 941 / 1672 : 1672 / 941;
    const assetWidth = Math.max(frame.width, screen * aspect);
    const assetHeight = assetWidth / aspect;
    setStyle(gallery, '--gallery-width', assetWidth + 'px');
    setStyle(gallery, '--gallery-height', assetHeight + 'px');
    setStyle(gallery, '--claim-center', ((screen - assetHeight) / 2 + assetHeight * .432) + 'px');
    setStyle(gallery, '--claim-width', Math.min(frame.width * .91, assetWidth * (portrait ? .71 : .39)) + 'px');
    setStyle(gallery, '--claim-type', Math.min(frame.width * (portrait ? .102 : .08), assetWidth * (portrait ? .089 : .052)) + 'px');
    const paper = claimPaper.getBoundingClientRect();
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

  function update(now) {
    scheduled = false;
    const css = setStyle;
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
    const zoom = smooth(range(museumProgress, .27, .58));
    const closeup = smooth(range(museumProgress, .49, .60));

    const toneAt = y => {
      if (y >= closingBox.top && (!animateStory || closingEnter > .5)) return 'dark';
      if (y >= workspaceBox.top || (y >= comparisonBox.top && (!animateStory || comparisonEnter > .5))) return 'light';
      if (y >= reflectionBox.top && (!animateStory || reflectionEnter > .5)) return 'dark';
      if (y >= answerBox.top) return 'light';
      if (y >= museumBox.top && (animateStory ? closeup > .47 : y > museumBox.top + screen)) return 'light';
      return 'dark';
    };
    header.dataset.tone = toneAt(header.offsetHeight / 2);

    if (!animateStory) {
      gallery.style.transform = '';
      write(prompt, question);
      write(lead, opening);
      write(answerBody, explanation);
      write(reflectionText, finalThought);
      prompt.classList.remove('typing');
      sparks.clear();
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
    const heroCamera = smooth(range(-museumBox.top / screen, -1.4, .74));
    css(hero, '--hero-lens', mix(1, 1.17, heroCamera));
    css(hero, '--hero-pan', `${heroCamera * screen * -.045}px`);
    css(hero, '--hero-rise', `${heroCamera * screen * .021}px`);
    css(closing, '--closing-lens', mix(1.12, 1, easeOut(closingEnter)));
    css(museum, '--closeup', closeup);
    arrows.forEach((arrow, index) => {
      const show = .61 + index * .090;
      css(labels[index], '--arrow-label', range(museumProgress, show, show + .032));
      css(arrow, '--arrow-draw', smooth(range(museumProgress, show + .021, show + .079)));
      css(arrow, '--arrow-tip', smooth(range(museumProgress, show + .068, show + .079)));
    });
    const { dx, dy, scale } = paperLayout;
    const galleryEntry = 1 - easeOut(museumEnter);
    gallery.style.transform = `translate3d(${dx * zoom}px, ${dy * zoom + galleryEntry * screen * .035}px, 0) scale(${mix(1, scale, zoom) + galleryEntry * .17})`;

    const answerProgress = progress(answerBox, overlap - 1);
    const promptProgress = range(answerProgress, .06, .32);
    const streamProgress = range(answerProgress, .43, .88);
    write(prompt, type(question, promptProgress));
    prompt.classList.toggle('typing', promptProgress < 1);
    const promptOpen = easeOut(range(answerProgress, 0, .105));
    css(answer, '--prompt-open', mix(.65, 1, promptOpen));
    css(answer, '--prompt-seat', `${(1 - promptOpen) * screen * .095}px`);
    const streamIn = smooth(range(answerProgress, .34, .44));
    css(answer, '--stream-in', streamIn);
    css(answer, '--stream-rise', `${16 * (1 - streamIn)}px`);
    css(answer, '--stream-lines', 1 - range(streamProgress, .62, .94));
    write(lead, type(opening, range(streamProgress, 0, .29)));
    write(answerBody, type(explanation, range(streamProgress, .29, 1)));

    const windowDolly = smooth(range(-reflectionBox.top / screen, 0, 3.7));
    css(reflection, '--window-lens', mix(1.025, 1.135, windowDolly));
    if (reflectionEnter > .65 && comparisonEnter < .15 && !document.hidden) {
      if (lastReflectionFrame) reflectionClock += Math.min(now - lastReflectionFrame, 60);
      lastReflectionFrame = now;
      const end = reflectionSteps.findIndex(step => reflectionClock < step[0]);
      if (end === 0) {
        write(reflectionText, '');
        requestUpdate();
      } else if (end < 0) {
        write(reflectionText, finalThought);
      } else {
        const [startAt, from] = reflectionSteps[end - 1];
        const [endAt, to] = reflectionSteps[end];
        const writing = to.length >= from.length;
        const count = Math.floor(mix(from.length, to.length, range(reflectionClock, startAt, endAt)));
        write(reflectionText, (writing ? to : from).slice(0, count));
        requestUpdate();
      }
    } else {
      lastReflectionFrame = 0;
      if (reflectionEnter <= .15) {
        reflectionClock = 0;
        write(reflectionText, '');
      }
    }

    const collision = progress(comparisonBox, 0, .84);
    const approach = range(collision, .17, .54) ** 2.3;
    const recovery = range(collision, .54, .77);
    const rebound = Math.sin(recovery * Math.PI * 2.4) * (1 - recovery) ** 2.3;
    const reframe = smooth(range(collision, .60, .85));
    const mobile = comparison.offsetWidth <= 740;
    css(conventional, '--card-x', `${(mobile ? 0 : 50 * (1 - smooth(range(collision, .26, .54)))) - 7 * rebound}%`);
    css(conventional, '--card-tilt', `${-7 * rebound}deg`);
    css(conventional, '--card-yaw', `${-13 * rebound}deg`);
    css(socratic, '--card-in', smooth(range(collision, .18, .42)));
    css(socratic, '--card-x', `${mix(mobile ? 75 : 158, -7, approach) + 7 * reframe + 11 * rebound}%`);
    css(socratic, '--card-y', `${mix(mobile ? 115 : -105, mobile ? -36 : -4, approach) * (1 - reframe) - rebound * 39}px`);
    css(socratic, '--card-z', `${mix(-345, 66, approach) * (1 - reframe)}px`);
    css(socratic, '--card-tilt', `${mix(mobile ? 24 : -28, 4, approach) * (1 - reframe) + 9 * rebound}deg`);
    css(socratic, '--card-yaw', `${mix(-57, 5, approach) * (1 - reframe) + 20 * rebound}deg`);

    if (collision < .44) {
      canStrike = true;
      strikeTime = null;
    }
    if (canStrike && collision >= .537) {
      canStrike = false;
      if (collision < .79 && comparisonBox.bottom > screen) strikeTime = now;
    }
    const impactAge = strikeTime === null ? -1 : (now - strikeTime) / 1000;
    const impactActive = impactAge >= 0 && impactAge < 2.25 && comparisonBox.bottom > 0;
    if (impactActive) {
      const shake = Math.sin(impactAge * 75) * Math.exp(-impactAge * 9);
      const pulse = Math.exp(-impactAge * 4) * range(impactAge, 0, .055);
      css(comparison, '--rig-shake-x', `${shake * (mobile ? 6 : 11)}px`);
      css(comparison, '--rig-shake-y', `${shake * -4}px`);
      css(comparison, '--rig-punch', 1 + pulse * (mobile ? .016 : .032));
      css(comparison, '--impact-shadow', pulse * .35);
      sparks.draw(impactAge, mobile);
      requestUpdate();
    } else {
      css(comparison, '--rig-shake-x', '0px');
      css(comparison, '--rig-shake-y', '0px');
      css(comparison, '--rig-punch', 1);
      css(comparison, '--impact-shadow', 0);
      sparks.clear();
    }

    const step = progress(workspaceBox, overlap - 1);
    scrollTabs(step < .35 ? 0 : step < .68 ? 1 : 2);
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
  galleryPhoto.addEventListener('load', measure);
  document.fonts.ready.then(measure);
  measure();
}

if (body.classList.contains('landing')) {
  setupStory();
  let lenis;
  let loadLenis;
  async function syncScroll() {
    if (!motion.matches || !roomForStickyScenes.matches) {
      lenis?.destroy();
      lenis = null;
      return;
    }
    loadLenis ??= import('https://cdn.jsdelivr.net/npm/lenis@1.3.15/dist/lenis.mjs').catch(() => null);
    const library = await loadLenis;
    if (!library || lenis || !motion.matches || !roomForStickyScenes.matches) return;
    lenis = new library.default({
      autoRaf: true,
      wheelMultiplier: .68,
      lerp: .067
    });
  }
  syncScroll();
  motion.addEventListener('change', syncScroll);
  roomForStickyScenes.addEventListener('change', syncScroll);
  document.addEventListener('click', event => {
    if (!lenis || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const link = event.target.closest('a[href="#museum"], a[href="#comparison"]');
    if (!link) return;
    const target = document.querySelector(link.hash);
    const offset = parseFloat(getComputedStyle(target).scrollMarginTop);
    const destination = target.getBoundingClientRect().top + window.scrollY - offset;
    event.preventDefault();
    if (location.hash !== link.hash) history.pushState(null, '', link.hash);
    lenis.scrollTo(destination, { duration: 1.8, onComplete: () => target.focus({ preventScroll: true }) });
  });
  function openCredits() {
    if (location.hash === '#artwork-credits') document.getElementById('artwork-credits').open = true;
  }
  openCredits();
  window.addEventListener('hashchange', openCredits);
}

const sculpture = document.querySelector('[data-depth]');
const embers = document.querySelector('.fault-embers');
if (embers) mountFractureEmbers(embers, motion);
let modelRequested = false;
function loadSculpture() {
  if (!sculpture || modelRequested || !motion.matches || navigator.connection?.saveData) return;
  modelRequested = true;
  import('./home-sculpture.js').then(({ mountDepthCamera }) => mountDepthCamera(sculpture, motion)).catch(() => {
    // The full-resolution plate stays visible when WebGL or the CDN is unavailable.
  });
}
if (document.readyState === 'complete') loadSculpture();
else window.addEventListener('load', loadSculpture, { once: true });
motion.addEventListener('change', loadSculpture);
