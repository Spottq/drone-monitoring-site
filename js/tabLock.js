// Одна вкладка — один симулятор. Две работающие вкладки одного адреса пишут в общую IndexedDB
// и выдают объектам одинаковые ID, поэтому симулятор запускается только во вкладке,
// которая держит блокировку (Web Locks API). Блокировка снимается сама при закрытии вкладки,
// и следующая ожидающая вкладка запускается автоматически. Вкладка может забрать симулятор
// себе: она отправляет запрос через BroadcastChannel, а текущая владелица останавливается.
export function createTabLock({
  name = 'drone-monitoring-simulator',
  locks = globalThis.navigator?.locks,
  Channel = globalThis.BroadcastChannel,
} = {}) {
  const channel = Channel ? new Channel(name) : null;
  let releaseLock = null;
  let takeoverHandler = null;
  let held = false;

  channel?.addEventListener('message', async (event) => {
    if (event.data?.type !== 'takeover' || !held) return;
    try { await takeoverHandler?.(); } finally { release(); }
  });

  // Удерживает блокировку, пока не вызван release(): колбэк Web Locks держит её до выполнения промиса.
  function hold(lock) {
    if (!lock) return null;
    held = true;
    return new Promise((resolve) => { releaseLock = resolve; });
  }

  function release() {
    held = false;
    releaseLock?.();
    releaseLock = null;
  }

  return {
    // Возвращает промис, который выполняется, когда вкладка стала владелицей симулятора.
    // onWaiting вызывается, если симулятор уже занят другой вкладкой.
    acquire({ onWaiting = () => {} } = {}) {
      if (!locks) { held = true; return Promise.resolve({ supported: false }); }
      return new Promise((resolve, reject) => {
        locks.request(name, { ifAvailable: true }, (lock) => {
          if (lock) { resolve({ supported: true, waited: false }); return hold(lock); }
          onWaiting();
          locks.request(name, (queued) => { resolve({ supported: true, waited: true }); return hold(queued); }).catch(reject);
          return null;
        }).catch(reject);
      });
    },
    // Просит текущую владелицу остановить симулятор и освободить блокировку.
    requestTakeover() { channel?.postMessage({ type: 'takeover' }); },
    // Обработчик выполняется у владелицы перед освобождением блокировки (пауза, сохранение).
    onTakeover(handler) { takeoverHandler = handler; },
    isHeld: () => held,
    canTakeover: () => Boolean(channel && locks),
    release,
    dispose() { release(); channel?.close(); },
  };
}
