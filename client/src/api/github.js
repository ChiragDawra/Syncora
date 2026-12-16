import api from './client';

// GitHub integration: connect a repo, see contributions, ask GitHub to verify a task
export const getGithub = (teamId, cfg) => api.get(`/teams/${teamId}/github`, cfg);
export const connectGithub = (teamId, body) => api.put(`/teams/${teamId}/github`, body);
export const disconnectGithub = (teamId) => api.delete(`/teams/${teamId}/github`);
export const getContributors = (teamId, cfg) => api.get(`/teams/${teamId}/github/contributors`, cfg);
export const verifyOnGithub = (taskId) => api.post(`/tasks/${taskId}/github/verify`);
