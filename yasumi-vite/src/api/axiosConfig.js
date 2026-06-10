import axios from 'axios';

const api = axios.create({
  baseURL: 'http://localhost:3002/api'
});

// Este interceptor agarra el Token guardado en el navegador 
// y lo envía al backend en cada consulta para verificar si eres admin
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('yasumi_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default api;