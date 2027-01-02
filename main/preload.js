'use strict';
const { contextBridge, ipcRenderer } = require('electron');

function on(channel, handler) {
  const fn = (_ev, payload) => handler(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

contextBridge.exposeInMainWorld('amadeus2', {
  windowMode: process.argv.includes('--amadeus-mode=pet') ? 'pet' : 'theater',
  getLicense: () => ipcRenderer.invoke('about:license'),
  getPaths: () => ipcRenderer.invoke('app:paths'),
  getCharacter: () => ipcRenderer.invoke('character:get'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),

  readSessionBackup: () => ipcRenderer.invoke('history:read'),
  backupSessions: (raw, seed) => ipcRenderer.invoke('history:backup', raw, seed),
  exportSessions: (raw, original) => ipcRenderer.invoke('history:export', raw, original ? 'original' : 'all'),
  exportSession: raw => ipcRenderer.invoke('history:export', raw, 'single'),

  // 聊天与会话梗概
  chatSend: (payload) => ipcRenderer.invoke('chat:send', payload),
  rememberTurn: payload=>ipcRenderer.invoke('chat:remember',payload),
  discardTurn: payload => ipcRenderer.invoke('chat:discard', payload),
  commitRetry: payload => ipcRenderer.invoke('chat:commit-retry', payload),
  chatAbort: () => ipcRenderer.invoke('chat:abort'),
  recapSession: (messages, link) => ipcRenderer.invoke('chat:recap', messages, link),

  // 长期记忆管理
  archiveState: s=>ipcRenderer.invoke('archive:state',s),
  archiveList: ()=>ipcRenderer.invoke('archive:list'),
  archiveTrace: ()=>ipcRenderer.invoke('archive:trace'),
  archiveSource: id=>ipcRenderer.invoke('archive:source',id),
  archiveCollect: (s,online,retry,firstLook)=>ipcRenderer.invoke('archive:collect',s,online,retry,firstLook),
  archiveRevise: args=>ipcRenderer.invoke('archive:revise',args),
  archiveChange: args=>ipcRenderer.invoke('archive:change',args),
  archiveSync: s=>ipcRenderer.invoke('archive:sync',s),
  memoryList: () => ipcRenderer.invoke('memory:list'),
  memoryEdit: data=>ipcRenderer.invoke('memory:edit',data),
  memoryPause: data=>ipcRenderer.invoke('memory:pause',data),
  memoryRestore: ()=>ipcRenderer.invoke('memory:restore'),
  memoryAdd: (payload) => ipcRenderer.invoke('memory:add', payload),
  memoryRemove: (text) => ipcRenderer.invoke('memory:remove', text),
  memoryClear: () => ipcRenderer.invoke('memory:clear'),
  undoPin: replyId => ipcRenderer.invoke('memory:undo-pin', replyId),

  // 对话语音与转写
  ttsStop: () => ipcRenderer.invoke('tts:stop'),
  ttsPlayed: (payload) => ipcRenderer.invoke('tts:played', payload),
  forgetSession: id => ipcRenderer.invoke('session:forget', id),
  asrAbort: () => ipcRenderer.invoke('asr:abort'),
  onChatProgress: cb => on('chat:progress', cb),
  asrTranscribe: (wavArrayBuffer) => ipcRenderer.invoke('asr:transcribe', wavArrayBuffer),

  // 监听事件
  onChatDelta: (cb) => on('chat:delta', cb),
  onChatDone: (cb) => on('chat:done', cb),
  onChatTranslation: (cb) => on('chat:translation', cb),
  onChatError: (cb) => on('chat:error', cb),
  onMemoryUpdated: (cb) => on('memory:updated', cb),
  onTtsBatch: (cb) => on('tts:batch', cb),
  onTtsStart: (cb) => on('tts:start', cb),
  onTtsStopped: (cb) => on('tts:stopped', cb),
  onTtsError: (cb) => on('tts:error', cb),

  // 桌宠模式与桌面视觉感知
  petSetMode: (mode) => ipcRenderer.invoke('pet:set-mode', mode),
  petReady: () => ipcRenderer.invoke('pet:ready'),
  petSetIgnoreMouse: (ignore) => ipcRenderer.send('pet:set-ignore-mouse', Boolean(ignore)),
  petUpdateLayout: (rect) => ipcRenderer.send('pet:update-layout', rect),
  petMoveWindow: (x, y) => ipcRenderer.send('pet:move-window', { x, y }),
  petDragStart: () => ipcRenderer.send('pet:drag-start'),
  petDragMove: () => ipcRenderer.send('pet:drag-move'),
  petDragEnd: () => ipcRenderer.send('pet:drag-end'),
  petSaveBounds: () => ipcRenderer.invoke('pet:save-bounds'),
  petZoom: (delta) => ipcRenderer.invoke('pet:zoom', delta),
  petSetAlwaysOnTop: (flag) => ipcRenderer.invoke('pet:set-always-on-top', Boolean(flag)),
  petSetAutoStart: (flag) => ipcRenderer.invoke('pet:set-autostart', Boolean(flag)),
  petSetShortcuts: (patch) => ipcRenderer.invoke('pet:set-shortcuts', patch),
  petSetGazeGlobal: (flag) => ipcRenderer.invoke('pet:set-gaze-global', Boolean(flag)),
  petOpenContextMenu: () => ipcRenderer.invoke('pet:context-menu'),
  petToggleInput: (open) => ipcRenderer.invoke('pet:toggle-input', open),
  petCaptureScreen: (opts) => ipcRenderer.invoke('pet:capture-screen', opts),
  petActiveWindow: () => ipcRenderer.invoke('pet:active-window'),
  petVoiceStatus: () => ipcRenderer.invoke('pet:voice-status'),
  petVoicePregenerate: () => ipcRenderer.invoke('pet:voice-pregenerate'),
  petTouchVoice: (id) => ipcRenderer.invoke('pet:touch-voice', id),
  onPetCursor: (cb) => on('pet:cursor', cb),
  onPetBodyHover: (cb) => on('pet:body-hover', cb),
  onPetCommand: (cb) => on('pet:command', cb),
  onPetVoiceProgress: (cb) => on('pet:voice-progress', cb),
});
