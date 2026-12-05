// One explicit mailbox, supplied through server settings. No signup, wildcard, or domain allowlist.
export function ownerAddress(value) {
  if (typeof value !== 'string' || value.length > 254) return ''
  const email = value.trim().toLowerCase()
  return /^[a-z0-9._%+'-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/.test(email) ? email : ''
}
