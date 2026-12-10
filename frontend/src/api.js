export const getToken = () => localStorage.getItem("token")
export const setToken = (t) => (t ? localStorage.setItem("token", t) : localStorage.removeItem("token"))

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`)
  return data
}

export const fileUrl = (id, download = false) =>
  `/api/files/${id}?token=${encodeURIComponent(getToken())}${download ? '&download=1' : ''}`

/** multipart POST with upload progress (0..1) */
export function upload(path, form, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('POST', `/api${path}`)
    x.setRequestHeader('Authorization', `Bearer ${getToken()}`)
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    x.onload = () => {
      let d = {}
      try { d = JSON.parse(x.responseText) } catch {}
      x.status < 300 ? resolve(d) : reject(new Error(d.detail || 'Upload failed'))
    }
    x.onerror = () => reject(new Error('Network error'))
    x.send(form)
  })
}
