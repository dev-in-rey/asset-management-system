export function dataProvider() {
  const value = process.env.ITAMS_DATA_PROVIDER;
  if (value === undefined || value === 'postgres' || value === '') return 'postgres';
  if (value === 'sharepoint') return 'sharepoint';
  throw new Error('ITAMS_DATA_PROVIDER must be postgres or sharepoint');
}

export function sharePointConfigured() {
  return Boolean(process.env.ENTRA_TENANT_ID && process.env.ENTRA_WEB_CLIENT_ID &&
    process.env.ENTRA_WEB_CERT_THUMBPRINT && process.env.ENTRA_WEB_PRIVATE_KEY && process.env.ITAMS_SESSION_KEY &&
    process.env.SPO_CORE_SITE_ID && process.env.SPO_CORE_CLIENT_ID && process.env.SPO_CORE_CERT_THUMBPRINT &&
    process.env.SPO_CORE_PRIVATE_KEY && process.env.SPO_CORE_LIST_IDS);
}

export function sharePointRegistrationEnabled() {
  return process.env.ITAMS_SHAREPOINT_REGISTRATION === 'true';
}
