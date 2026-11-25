import { formatTime } from './utils/ui.js';

// Каркас интерфейса: часы, вкладки разделов, переключатель правой панели и выдвижные панели.
export function createLayout({ onViewChange = () => {}, beforeViewChange = () => {} } = {}) {
  const clock = document.getElementById('wall-clock');
  const updateClock = () => { const now = new Date(); clock.dateTime = now.toISOString(); clock.textContent = formatTime(now); };
  updateClock();
  const clockTimer = setInterval(updateClock, 1000);

  // ---------- Вкладки разделов (шаблон ARIA tablist) ----------
  const tabs = [...document.querySelectorAll('.tabs [role=tab]')];
  let currentView = 'monitoring';
  // Подсветка активной вкладки плавно переезжает к выбранной.
  const tabList = document.querySelector('.tabs');
  const indicator = document.createElement('span');
  indicator.className = 'tab-indicator is-instant';
  indicator.setAttribute('aria-hidden', 'true');
  tabList.prepend(indicator);
  tabList.classList.add('has-indicator');
  function moveIndicator(instant = false) {
    const active = tabs.find((tab) => tab.dataset.view === currentView);
    if (!active?.offsetWidth) return;
    indicator.classList.toggle('is-instant', instant);
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.height = `${active.offsetHeight}px`;
    indicator.style.borderRadius = getComputedStyle(active).borderRadius;
    indicator.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  }
  new ResizeObserver(() => moveIndicator(true)).observe(tabList);
  function selectView(name, focusTab = false) {
    if (name === currentView && !focusTab) return;
    const previous = currentView;
    beforeViewChange(previous, name);
    currentView = name;
    closePanel(false);
    for (const tab of tabs) {
      const selected = tab.dataset.view === name;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      tab.classList.toggle('is-active', selected);
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
      if (selected && focusTab) tab.focus();
    }
    moveIndicator();
    document.getElementById('main-content').scrollTop = 0;
    // Адрес вида …/#stats позволяет открыть нужный раздел сразу (удобно для защиты и снимков).
    window.history.replaceState(null, '', name === 'monitoring' ? window.location.pathname + window.location.search : `#${name}`);
    onViewChange(name, previous);
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectView(tab.dataset.view));
    tab.addEventListener('keydown', (event) => {
      const keys = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 };
      if (!(event.key in keys)) return;
      event.preventDefault();
      selectView(tabs[keys[event.key]].dataset.view, true);
    });
  });

  // ---------- Переключатель «БПЛА / Зоны и посты» в правой панели ----------
  const paneTabs = [...document.querySelectorAll('.pane-switch [role=tab]')];
  function selectPane(id) {
    for (const tab of paneTabs) {
      const selected = tab.getAttribute('aria-controls') === id;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
    }
  }
  paneTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectPane(tab.getAttribute('aria-controls')));
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const next = paneTabs[(index + 1) % paneTabs.length];
      next.focus();
      selectPane(next.getAttribute('aria-controls'));
    });
  });

  // ---------- Выдвижные панели на ширине < 1024 px ----------
  const mobile = window.matchMedia('(max-width: 1023px)');
  const panels = [...document.querySelectorAll('.side-panel')];
  const openButtons = [...document.querySelectorAll('[data-open-panel]')];
  const backdrop = document.getElementById('drawer-backdrop');
  const background = [...document.querySelectorAll('.topbar, .map-panel')];
  let activePanel = null, returnFocus = null;

  function closePanel(restoreFocus = true) {
    if (!activePanel) return;
    activePanel.classList.remove('is-open');
    ['role', 'aria-modal', 'tabindex'].forEach((name) => activePanel.removeAttribute(name));
    activePanel = null;
    backdrop.hidden = true;
    background.forEach((node) => { node.inert = false; });
    panels.forEach((panel) => { panel.inert = mobile.matches; });
    openButtons.forEach((button) => button.setAttribute('aria-expanded', 'false'));
    if (restoreFocus) returnFocus?.focus();
    returnFocus = null;
  }
  function openPanel(id, trigger) {
    if (!mobile.matches) return;
    closePanel(false);
    const panel = document.getElementById(id);
    activePanel = panel;
    returnFocus = trigger;
    panel.inert = false;
    panel.classList.add('is-open');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.tabIndex = -1;
    backdrop.hidden = false;
    trigger?.setAttribute('aria-expanded', 'true');
    background.forEach((node) => { node.inert = true; });
    panel.querySelector('[data-close-panel]').focus();
  }
  function syncPanelMode() {
    closePanel(false);
    panels.forEach((panel) => { panel.inert = mobile.matches; });
  }
  openButtons.forEach((button) => button.addEventListener('click', () => openPanel(button.dataset.openPanel, button)));
  document.querySelectorAll('[data-close-panel]').forEach((button) => button.addEventListener('click', () => closePanel()));
  backdrop.addEventListener('click', () => closePanel());
  document.addEventListener('keydown', (event) => {
    if (!activePanel) return;
    if (event.key === 'Escape') { event.preventDefault(); closePanel(); return; }
    if (event.key !== 'Tab') return;
    // Фокус остаётся внутри открытой панели.
    const focusable = [...activePanel.querySelectorAll('button, input, select, summary, a[href], [tabindex="0"]')]
      .filter((node) => !node.matches(':disabled') && node.getClientRects().length > 0);
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === activePanel)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  mobile.addEventListener('change', syncPanelMode);
  syncPanelMode();

  return {
    selectView, selectPane, closePanel,
    // Открывает раздел из адреса страницы, если он указан (#history, #stats, #events).
    openFromHash() {
      const name = window.location.hash.slice(1);
      if (tabs.some((tab) => tab.dataset.view === name)) selectView(name);
    },
    currentView: () => currentView,
    isMobile: () => mobile.matches,
    dispose() { clearInterval(clockTimer); },
  };
}
