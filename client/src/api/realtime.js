import api from './client';

// Live updates (Server-Sent Events). EventSource cannot send headers, so the app first
// swaps its JWT for a 60-second stream ticket and puts that in the stream URL.
export const getStreamTicket = () => api.post('/realtime/ticket');
export const streamUrl = (ticket) => `${import.meta.env.VITE_API_URL || '/api'}/realtime/stream?ticket=${encodeURIComponent(ticket)}`;
