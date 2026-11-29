const features = ['chat', 'workspace', 'growth'];
const captions = [
  'Work through an idea one question at a time.',
  'Open the whiteboard beside the same conversation to organise your thinking.',
  'Follow how your reasoning develops across sessions.'
];

export function mountWorkspacePreview(section) {
  const list = section.querySelector('.workspace-tabs');
  const tabs = features.map(feature => list.querySelector('#tab-' + feature));
  const preview = section.querySelector('.workspace-preview');
  const app = preview.querySelector('.preview-app');
  const board = preview.querySelector('.preview-board');
  const portfolio = preview.querySelector('.preview-portfolio');
  const caption = preview.querySelector('.preview-caption');
  const boardButton = preview.querySelector('.preview-board-button');
  const closeBoard = preview.querySelector('.preview-board-close');
  const portfolioButton = preview.querySelector('.preview-portfolio-button');
  const back = preview.querySelector('.preview-back');
  const amplitude = preview.querySelector('.preview-amplitude input');
  const amplitudeValue = preview.querySelector('.preview-amplitude output');
  const sine = preview.querySelector('.preview-sine');

  let selected = -1;
  let previousApp = 0;
  let scrollIndex = 0;

  function reveal(element, visible) {
    element.inert = !visible;
    element.setAttribute('aria-hidden', String(!visible));
  }

  function select(index) {
    if (selected === index) return;
    selected = index;
    const feature = features[index];
    const growth = feature === 'growth';
    if (!growth) previousApp = index;
    const boardOpen = previousApp === 1;

    tabs.forEach((tab, tabIndex) => {
      const active = tabIndex === index;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    preview.dataset.feature = feature;
    preview.toggleAttribute('data-board-open', boardOpen);
    preview.setAttribute('aria-labelledby', tabs[index].id);
    boardButton.setAttribute('aria-expanded', String(boardOpen));
    reveal(board, boardOpen);
    reveal(app, !growth);
    reveal(portfolio, growth);
    caption.textContent = captions[index];
  }

  list.setAttribute('role', 'tablist');
  const compactTabs = matchMedia('(max-width: 740px)');
  const setOrientation = () => list.setAttribute('aria-orientation', compactTabs.matches ? 'horizontal' : 'vertical');
  setOrientation();
  compactTabs.addEventListener('change', setOrientation);
  preview.setAttribute('role', 'tabpanel');
  preview.setAttribute('aria-describedby', caption.id);
  preview.tabIndex = 0;
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', preview.id);
    tab.addEventListener('click', () => select(index));
  });
  list.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const next = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      ArrowUp: (index + tabs.length - 1) % tabs.length,
      ArrowDown: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(next);
    tabs[next].focus({ preventScroll: true });
  });

  boardButton.addEventListener('click', () => select(previousApp === 1 ? 0 : 1));
  closeBoard.addEventListener('click', () => {
    select(0);
    boardButton.focus({ preventScroll: true });
  });
  portfolioButton.addEventListener('click', () => {
    select(2);
    back.focus({ preventScroll: true });
  });
  back.addEventListener('click', () => {
    select(previousApp);
    portfolioButton.focus({ preventScroll: true });
  });

  function plot() {
    const value = amplitude.valueAsNumber;
    const points = Array.from({ length: 61 }, (_, index) => {
      const x = index * 5;
      const y = 35 - value * 13 * Math.sin(index / 60 * Math.PI * 4);
      return x + ' ' + y.toFixed(2);
    });
    sine.setAttribute('d', 'M' + points.join(' L'));
    amplitudeValue.value = value.toFixed(1);
  }
  amplitude.addEventListener('input', plot);
  plot();

  select(0);
  preview.setAttribute('data-ready', '');
  return index => {
    if (index === scrollIndex) return;
    const focused = document.activeElement;
    if (focused?.matches(':focus-visible') && (list.contains(focused) || preview.contains(focused))) return;
    scrollIndex = index;
    select(index);
  };
}
