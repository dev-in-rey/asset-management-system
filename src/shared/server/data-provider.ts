export function sampleWorkspace() {
  return process.env.ITAMS_DEPLOYMENT !== 'live' && !entraConfigured();
}

export function entraConfigured() {
  return Boolean(process.env.ENTRA_TENANT_ID && process.env.ENTRA_WEB_CLIENT_ID &&
    process.env.ENTRA_WEB_CERT_THUMBPRINT && process.env.ENTRA_WEB_PRIVATE_KEY && process.env.ITAMS_SESSION_KEY);
}

export function sharePointConnectionConfigured() {
  return Boolean(process.env.SPO_CORE_SITE_ID && process.env.SPO_CORE_CLIENT_ID && process.env.SPO_CORE_CERT_THUMBPRINT &&
    process.env.SPO_CORE_PRIVATE_KEY && process.env.SPO_CORE_LIST_IDS);
}

export function sharePointRegistrationEnabled() {
  return process.env.ITAMS_SHAREPOINT_REGISTRATION === 'true';
}
