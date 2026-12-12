import api from './client';

// "Viewing now": a heartbeat every 20 s keeps you on a board's viewer list
export const listViewers = (boardId, cfg) => api.get(`/boards/${boardId}/presence`, cfg);
export const heartbeat = (boardId) => api.post(`/boards/${boardId}/presence`);
export const leaveBoard = (boardId) => api.delete(`/boards/${boardId}/presence`);
