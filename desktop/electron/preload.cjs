const { contextBridge, ipcRenderer } = require("electron");

const call = name => request => ipcRenderer.invoke(`bridge:${name}`, request);

contextBridge.exposeInMainWorld("bridge", {
  bootstrap: call("bootstrap"),
  activity: call("activity"),
  history: call("history"),
  organize: call("organize"),
  undoOrganize: call("undo-organize"),
  openFolder: call("open-folder"),
  reviewDelete: call("review-delete"),
  deleteSession: call("delete-session"),
  chooseInstructions: call("choose-instructions"),
  chooseDocuments: call("choose-documents"),
  readClipboard: call("read-clipboard"),
  export: call("export"),
  openChat: call("open-chat"),
  workflows: call("workflows"),
  chooseWorkspace: call("choose-workspace"),
  prepare: call("prepare"),
  read: call("read"),
  check: call("check"),
  save: call("save"),
  approve: call("approve"),
  revoke: call("revoke"),
  launch: call("launch"),
  setTheme: call("set-theme"),
});
