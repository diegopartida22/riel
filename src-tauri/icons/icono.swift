// Dibuja el icono de Riel a 1024×1024, que es de donde sale todo lo demás:
//
//     swift src-tauri/icons/icono.swift /tmp/riel-1024.png
//     npx tauri icon /tmp/riel-1024.png
//
// Está aquí para que el icono se pueda rehacer: un repositorio con un `.icns` y ninguna forma
// de volver a producirlo obliga a quien quiera cambiar un color a redibujarlo entero.
//
// El motivo es el gesto que más se repite en la app (spec 3.6): la casilla que se llena y el
// tachado que sale de ella hacia la derecha. Es también lo que dibuja el nombre — la tarea
// cumplida va sobre un riel que sigue hasta el borde, apagado, por donde pasará la siguiente.
// El icono de antes dibujaba el riel de discos de color del panel, que se fue en la 1.0.
//
// El glifo `riel` de la barra de menú (`scripts/make-tray-icons.mjs`) es esta misma marca en
// una sola tinta.
import AppKit

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "riel-1024.png"
func rgb(_ h: Int, _ a: CGFloat = 1) -> NSColor {
  NSColor(srgbRed: CGFloat((h >> 16) & 255)/255, green: CGFloat((h >> 8) & 255)/255, blue: CGFloat(h & 255)/255, alpha: a)
}
func canvas(_ w: Int, _ h: Int, _ name: String, _ draw: () -> Void) {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  draw()
  NSGraphicsContext.current = nil
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: name))
}
/// Superelipse centrada: la forma de un icono de macOS.
func squircle(cx: CGFloat, cy: CGFloat, r: CGFloat, n: CGFloat = 5) -> NSBezierPath {
  let p = NSBezierPath()
  for i in 0...720 {
    let t = CGFloat(i) / 720 * 2 * .pi
    let c = cos(t), s = sin(t)
    let x = cx + r * (c < 0 ? -1 : 1) * pow(abs(c), 2 / n)
    let y = cy + r * (s < 0 ? -1 : 1) * pow(abs(s), 2 / n)
    i == 0 ? p.move(to: NSPoint(x: x, y: y)) : p.line(to: NSPoint(x: x, y: y))
  }
  p.close(); return p
}
/// La marca: la casilla cumplida y el riel que sale de ella. `u` es la unidad (1 = lienzo de 1024).
func mark(u: CGFloat, ox: CGFloat, oy: CGFloat, disc: NSColor?, discTop: NSColor?, tick: NSColor, rail: NSColor, shadow: Bool) {
  func P(_ x: CGFloat, _ top: CGFloat) -> NSPoint { NSPoint(x: ox + x * u, y: oy + (1024 - top) * u) }
  let c = P(368, 512), r = 150 * u
  let circle = NSBezierPath(ovalIn: NSRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r))
  if let disc = disc {
    NSGraphicsContext.saveGraphicsState()
    if shadow { let s = NSShadow(); s.shadowColor = NSColor(white: 0, alpha: 0.45); s.shadowBlurRadius = 36 * u; s.shadowOffset = NSSize(width: 0, height: -16 * u); s.set() }
    disc.setFill(); circle.fill()
    NSGraphicsContext.restoreGraphicsState()
    if let top = discTop { NSGradient(starting: top, ending: disc)!.draw(in: circle, angle: -90) }
  } else {
    let ring = NSBezierPath(ovalIn: NSRect(x: c.x - r + 22 * u, y: c.y - r + 22 * u, width: 2 * r - 44 * u, height: 2 * r - 44 * u))
    ring.lineWidth = 44 * u; tick.setStroke(); ring.stroke()
  }
  let t = NSBezierPath()
  t.move(to: P(302, 518)); t.line(to: P(348, 564)); t.line(to: P(436, 462))
  t.lineWidth = (disc == nil ? 40 : 42) * u; t.lineCapStyle = .round; t.lineJoinStyle = .round
  tick.setStroke(); t.stroke()
  let l = NSBezierPath(); l.move(to: P(574, 512)); l.line(to: P(786, 512))
  l.lineWidth = 46 * u; l.lineCapStyle = .round; rail.setStroke(); l.stroke()
}

// El icono de la app.
canvas(1024, 1024, out) {
  let body = squircle(cx: 512, cy: 512, r: 412)
  NSGraphicsContext.saveGraphicsState()
  let s = NSShadow(); s.shadowColor = NSColor(white: 0, alpha: 0.3); s.shadowBlurRadius = 24; s.shadowOffset = NSSize(width: 0, height: -12); s.set()
  rgb(0x1B1B1F).setFill(); body.fill()
  NSGraphicsContext.restoreGraphicsState()
  NSGradient(colors: [rgb(0x4A4B55), rgb(0x2A2A30), rgb(0x18181B)], atLocations: [0, 0.5, 1], colorSpace: .sRGB)!.draw(in: body, angle: -90)
  // El filo de luz de arriba, que es lo que despega el cuerpo del fondo.
  NSGraphicsContext.saveGraphicsState(); body.addClip()
  let rim = squircle(cx: 512, cy: 512, r: 409); rim.lineWidth = 6
  NSColor(white: 1, alpha: 0.16).setStroke(); rim.stroke()
  NSGraphicsContext.restoreGraphicsState()
  // El riel sigue hasta el borde, apagado: por ahí va a pasar lo siguiente.
  NSGraphicsContext.saveGraphicsState(); body.addClip()
  let track = NSBezierPath(); track.move(to: NSPoint(x: 100, y: 512)); track.line(to: NSPoint(x: 924, y: 512))
  track.lineWidth = 55; NSColor(white: 1, alpha: 0.07).setStroke(); track.stroke()
  NSGraphicsContext.restoreGraphicsState()
  mark(u: 1.2, ox: -102.4, oy: -102.4, disc: rgb(0x2E9E5B), discTop: rgb(0x63D896), tick: .white, rail: .white, shadow: true)
}
