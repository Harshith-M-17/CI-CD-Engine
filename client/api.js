import { fetch } from 'node-fetch';

export const getAllDeployments = async () => {
  const response = await fetch('/api/deployments');
  if (!response.ok) {
    throw new Error('Failed to fetch deployments');
  }
  return response.json();
};