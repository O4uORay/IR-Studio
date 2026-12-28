import { qrcodegen } from '../vendor/qrcodegen.ts'

export function irSyncQrPayload(connection: { ip: string; port: number; token: string }): string {
  return JSON.stringify({ ip: connection.ip, port: connection.port, token: connection.token })
}

export function irSyncDownloadUrl(connection: { ip: string; port: number; downloadToken: string }): string {
  const url = new URL("http://" + connection.ip + ':' + connection.port + '/download')
  url.searchParams.set('t', connection.downloadToken)
  return url.href
}

export function irSyncQrSvg(payload: string) {
  const qr = qrcodegen.QrCode.encodeText(payload, qrcodegen.QrCode.Ecc.MEDIUM)
  const quiet = 4
  const modules: string[] = []
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.getModule(x, y)) modules.push(`M${x + quiet},${y + quiet}h1v1h-1z`)
    }
  }
  return { size: qr.size + quiet * 2, path: modules.join('') }
}
