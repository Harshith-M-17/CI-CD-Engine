import axios from 'axios';

const API_BASE_URL = '/api';

// Shared axios instance with default timeout
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000, // 15s default
});

// Separate instance for deploys: they only start a container from an existing
// image (no clone/build), but Docker can be slow to start one under load
const longRunningClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000, // 60s
});

// --- Authentication -------------------------------------------------------
// The access token lives only in memory (never localStorage, which any injected
// script could read). The refresh token is an httpOnly cookie the browser sends
// to /api/auth/* automatically; JavaScript never sees it.
let accessToken = null;
let onSessionExpired = () => {};
export const setAccessToken = (token) => {
  accessToken = token;
};
export const getAccessToken = () => accessToken;
export const setSessionExpiredHandler = (handler) => {
  onSessionExpired = handler;
};

// Auth endpoints use a separate client without the retry interceptor below
const authClient = axios.create({ baseURL: `${API_BASE_URL}/auth`, timeout: 15000 });

// One refresh shared by all requests that hit 401 at the same time (single flight),
// so a burst of polling requests does not burn through rotating refresh tokens
let refreshing = null;
export const refreshSession = () => {
  refreshing ??= authClient
    .post('/refresh')
    .then(({ data }) => {
      setAccessToken(data.accessToken);
      return data;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
};

const withAuth = (client) => {
  client.interceptors.request.use((config) => {
    if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
    return config;
  });
  client.interceptors.response.use(undefined, async (error) => {
    const original = error.config;
    if (error.response?.status !== 401 || original._retried) throw error;
    original._retried = true;
    try {
      await refreshSession(); // access token expired: get a new one, then retry once
    } catch {
      setAccessToken(null);
      onSessionExpired();
      throw error;
    }
    return client(original);
  });
};
withAuth(apiClient);
withAuth(longRunningClient);

// Normalise failures to { error: string }, preferring the API's own message.
// NestJS error bodies look like { statusCode, message: string | string[], error }.
const toApiError = (error, fallback) => {
  const data = error.response?.data;
  const message = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
  return { error: message || data?.error || fallback };
};

// Start a new build; `config` holds optional build settings (unset = auto-detect)
export const startBuild = async (repoUrl, config) => {
  try {
    const response = await apiClient.post('/builds', { repoUrl, config });
    return response.data;
  } catch (error) {
    throw toApiError(error, 'Failed to start build');
  }
};

// Get all builds
export const getAllBuilds = async () => {
  try {
    const response = await apiClient.get('/builds');
    return response.data;
  } catch (error) {
    throw toApiError(error, 'Failed to fetch builds');
  }
};

// Get a specific build by ID
export const getBuildById = async (buildId) => {
  try {
    const response = await apiClient.get(`/builds/${buildId}`);
    return response.data;
  } catch (error) {
    throw toApiError(error, 'Failed to fetch build details');
  }
};

// Trigger deployment: runs the build's tested artifact image (never rebuilds)
export const triggerDeploy = async (buildId) => {
  try {
    const response = await longRunningClient.post('/deployments', { buildId });
    return response.data;
  } catch (error) {
    throw toApiError(error, 'Failed to trigger deployment');
  }
};

// Refresh deployment info (inspect running container and update DB)
export const refreshDeployInfo = async (buildId) => {
  try {
    const response = await apiClient.post('/deployments/refresh', { buildId });
    return response.data;
  } catch (error) {
    throw toApiError(error, 'Failed to refresh deployment info');
  }
};

// Get all deployments
export const getAllDeployments = async () => {
  try {
    const response = await apiClient.get('/deployments');
    return response.data;
  } catch (error) {
    throw toApiError(error, 'Failed to fetch deployments');
  }
};

// Lifecycle actions on a deployment: 'stop' | 'start' | 'restart'
export const deploymentAction = async (buildId, action) => {
  try {
    const response = await longRunningClient.post(`/deployments/${buildId}/${action}`);
    return response.data;
  } catch (error) {
    throw toApiError(error, `Failed to ${action} deployment`);
  }
};

// Remove the deployment's container (the build's artifact is kept)
export const deleteDeployment = async (buildId) => {
  try {
    const response = await longRunningClient.delete(`/deployments/${buildId}`);
    return response.data;
  } catch (error) {
    throw toApiError(error, 'Failed to delete deployment');
  }
};

export const register = async (email, password, name) => {
  try {
    const { data } = await authClient.post('/register', { email, password, ...(name ? { name } : {}) });
    setAccessToken(data.accessToken);
    return data;
  } catch (error) {
    throw toApiError(error, 'Registration failed');
  }
};

export const login = async (email, password) => {
  try {
    const { data } = await authClient.post('/login', { email, password });
    setAccessToken(data.accessToken);
    return data;
  } catch (error) {
    throw toApiError(error, 'Login failed');
  }
};

export const logout = async () => {
  try {
    await authClient.post('/logout');
  } finally {
    setAccessToken(null);
  }
};

// --- Projects (repository + branch, built on push via webhook) -------------
const call = async (request, fallback) => {
  try {
    return (await request()).data;
  } catch (error) {
    throw toApiError(error, fallback);
  }
};

export const getProjects = () => call(() => apiClient.get('/projects'), 'Failed to load projects');
export const getProject = (id) => call(() => apiClient.get(`/projects/${id}`), 'Failed to load project');
export const createProject = (project) =>
  call(() => apiClient.post('/projects', project), 'Failed to create project');
export const updateProject = (id, changes) =>
  call(() => apiClient.patch(`/projects/${id}`, changes), 'Failed to update project');
export const rotateWebhookSecret = (id) =>
  call(() => apiClient.post(`/projects/${id}/webhook-secret`), 'Failed to rotate secret');
export const buildProject = (id) =>
  call(() => apiClient.post(`/projects/${id}/builds`), 'Failed to start build');
export const getProjectBuilds = (id) =>
  call(() => apiClient.get('/builds', { params: { project: id } }), 'Failed to load builds');

// --- Project environment variables (secret values are write-only) ----------
export const getProjectEnv = (id) => call(() => apiClient.get(`/projects/${id}/env`), 'Failed to load variables');
export const setProjectEnv = (id, key, value, secret) =>
  call(() => apiClient.put(`/projects/${id}/env/${encodeURIComponent(key)}`, { value, secret }), 'Failed to save variable');
export const deleteProjectEnv = (id, key) =>
  call(() => apiClient.delete(`/projects/${id}/env/${encodeURIComponent(key)}`), 'Failed to delete variable');

// --- Deployment versions + rollback ----------------------------------------
export const getProjectDeployments = (id) =>
  call(() => apiClient.get(`/projects/${id}/deployments`), 'Failed to load deployments');
export const rollbackProject = (id, deploymentId) =>
  call(() => apiClient.post(`/projects/${id}/rollback`, { deploymentId }), 'Rollback failed');
