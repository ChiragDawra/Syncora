import api from './client';

export const API_BASE = import.meta.env.VITE_API_URL || '/api';
export const getStatus = (cfg) => api.get('/status', cfg);
export const getDemoConfig = (cfg) => api.get('/demo', cfg);
export const resetDemo = () => api.post('/demo/reset', null, { timeout: 60000 });
