import api from './client';

export const listNotifications = (params, cfg) => api.get('/notifications', { params, ...cfg });
export const markNotificationRead = (id) => api.patch(`/notifications/${id}/read`);
export const markAllNotificationsRead = () => api.post('/notifications/read-all');
