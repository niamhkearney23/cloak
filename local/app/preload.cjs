// The only bridge between the window and the engine. The page itself has no
// access to files, Node or the network.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Documents dropped onto the window. The page never gets a File object or a
// way to read one: only the location of each dropped item, as text. The paths
// are given to the app's own handler and are looked at (is it a folder?) by
// the main process; nothing is opened or read here.
let onDropped = null;
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (!onDropped) return;
  const paths = [];
  for (const f of e.dataTransfer?.files || []) {
    try { const p = webUtils.getPathForFile(f); if (p) paths.push(p); } catch { /* not a file from disk */ }
  }
  onDropped(paths, (e.dataTransfer?.files || []).length);
});

contextBridge.exposeInMainWorld('cloak', {
  call: (name, args) => ipcRenderer.invoke('cloak', name, args),
  onProgress: (fn) => ipcRenderer.on('progress', (event, p) => fn(p)),
  onDrop: (fn) => { onDropped = typeof fn === 'function' ? fn : null; },
});
