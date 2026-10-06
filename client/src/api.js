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
