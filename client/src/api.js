import axios from 'axios';

const API_BASE_URL = '/api';

// Shared axios instance with default timeout
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000, // 15s default
});

// Separate instance for long-running operations (deploy)
const longRunningClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 300000, // 5 minutes for deploy operations
});

// Normalise failures to { error: string }, preferring the API's own message.
// NestJS error bodies look like { statusCode, message: string | string[], error }.
const toApiError = (error, fallback) => {
  const data = error.response?.data;
  const message = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
  return { error: message || data?.error || fallback };
};

// Start a new build
export const startBuild = async (repoUrl) => {
  try {
    const response = await apiClient.post('/builds', { repoUrl });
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

// Trigger deployment (long-running — clones, builds image, starts container)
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
