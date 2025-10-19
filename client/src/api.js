import axios from 'axios';

const API_BASE_URL = '/api';

// Start a new build
export const startBuild = async (repoUrl) => {
  try {
    const response = await axios.post(`${API_BASE_URL}/start-build`, { repoUrl });
    return response.data;
  } catch (error) {
    throw error.response?.data || { error: 'Failed to start build' };
  }
};

// Get all builds
export const getAllBuilds = async () => {
  try {
    const response = await axios.get(`${API_BASE_URL}/builds`);
    return response.data;
  } catch (error) {
    throw error.response?.data || { error: 'Failed to fetch builds' };
  }
};

// Get a specific build by ID
export const getBuildById = async (buildId) => {
  try {
    const response = await axios.get(`${API_BASE_URL}/builds/${buildId}`);
    return response.data;
  } catch (error) {
    throw error.response?.data || { error: 'Failed to fetch build details' };
  }
};

// Trigger deployment
export const triggerDeploy = async (buildId) => {
  try {
    const response = await axios.post(`${API_BASE_URL}/deploy`, { buildId });
    return response.data;
  } catch (error) {
    throw error.response?.data || { error: 'Failed to trigger deployment' };
  }
};
