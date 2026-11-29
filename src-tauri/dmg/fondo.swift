// Dibuja el fondo de la ventana del DMG, a 1x y a 2x, y `tiffutil` los junta en un TIFF:
//
//     swift src-tauri/dmg/fondo.swift src-tauri/dmg
//     tiffutil -cathidpicheck src-tauri/dmg/fondo.png src-tauri/dmg/fondo@2x.png -out src-tauri/dmg/fondo.tiff
//
// Las posiciones cuadran con `bundle.macOS.dmg` de tauri.conf.json: los iconos van centrados
// en (170,200) y (490,200), y cada pozo abraza el icono y el nombre que el Finder le escribe
// debajo. Claro a propósito: el Finder escribe esos nombres en negro sobre una imagen de fondo.
import AppKit

let W: CGFloat = 660, H: CGFloat = 400
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let ink = NSColor(srgbRed: 28/255, green: 28/255, blue: 30/255, alpha: 1)

/// Un rectángulo dicho desde arriba, que es como se piensa una ventana.
func box(_ x: CGFloat, _ top: CGFloat, _ w: CGFloat, _ h: CGFloat) -> NSRect {
  NSRect(x: x, y: H - top - h, width: w, height: h)
}

func label(_ s: String, size: CGFloat, weight: NSFont.Weight, alpha: CGFloat, kern: CGFloat = 0) -> NSAttributedString {
  NSAttributedString(string: s, attributes: [
    .font: NSFont.systemFont(ofSize: size, weight: weight),
    .foregroundColor: ink.withAlphaComponent(alpha), .kern: kern])
}

func centered(_ a: NSAttributedString, top: CGFloat) {
  let s = a.size()
  a.draw(at: NSPoint(x: (W - s.width) / 2, y: H - top - s.height))
}

for scale in [1, 2] {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(W) * scale, pixelsHigh: Int(H) * scale,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = NSSize(width: W, height: H)
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

  NSColor(srgbRed: 0xEC/255, green: 0xEE/255, blue: 0xF2/255, alpha: 1).setFill()
  NSRect(x: 0, y: 0, width: W, height: H).fill()

  centered(label("Instala Riel", size: 26, weight: .bold, alpha: 1, kern: -0.5), top: 28)
  centered(label("Arrastra el icono a la carpeta Aplicaciones", size: 13, weight: .regular, alpha: 0.68), top: 66)

  // El pozo de la app: una tarjeta. El de Aplicaciones: punteado, que es como se dibuja un destino.
  let app = NSBezierPath(roundedRect: box(82, 116, 176, 184), xRadius: 26, yRadius: 26)
  NSColor(white: 1, alpha: 0.7).setFill(); app.fill()
  NSColor(white: 0, alpha: 0.07).setStroke(); app.lineWidth = 1; app.stroke()

  let drop = NSBezierPath(roundedRect: box(403, 117, 174, 182), xRadius: 25, yRadius: 25)
  NSColor(white: 1, alpha: 0.35).setFill(); drop.fill()
  drop.setLineDash([7, 6], count: 2, phase: 0); drop.lineWidth = 2
  ink.withAlphaComponent(0.3).setStroke(); drop.stroke()

  // La flecha: cuatro puntos que se vuelven línea, a la altura de los iconos.
  let y = H - 200
  ink.withAlphaComponent(0.5).setStroke(); ink.withAlphaComponent(0.5).setFill()
  for x in stride(from: CGFloat(282), through: 330, by: 16) {
    NSBezierPath(ovalIn: NSRect(x: x - 1.5, y: y - 1.5, width: 3, height: 3)).fill()
  }
  let arrow = NSBezierPath()
  arrow.move(to: NSPoint(x: 345, y: y)); arrow.line(to: NSPoint(x: 379, y: y))
  arrow.move(to: NSPoint(x: 366, y: y + 12)); arrow.line(to: NSPoint(x: 379, y: y)); arrow.line(to: NSPoint(x: 366, y: y - 12))
  arrow.lineWidth = 3; arrow.lineCapStyle = .round; arrow.lineJoinStyle = .round; arrow.stroke()

  // Los tres pasos, en píldoras, centrados como grupo.
  let steps = ["Arrastra", "Ábrela desde Aplicaciones", "Búscala en la barra de menú"]
  let texts = steps.map { label($0, size: 12, weight: .medium, alpha: 1) }
  let widths = texts.map { 12 + 16 + 7 + ceil($0.size().width) + 12 }
  var x = (W - widths.reduce(0, +) - 8 * CGFloat(steps.count - 1)) / 2
  for (i, t) in texts.enumerated() {
    let pill = NSBezierPath(roundedRect: box(x, 348, widths[i], 28), xRadius: 14, yRadius: 14)
    NSColor(white: 1, alpha: 0.7).setFill(); pill.fill()
    NSColor(white: 0, alpha: 0.07).setStroke(); pill.lineWidth = 1; pill.stroke()
    ink.setFill(); NSBezierPath(ovalIn: box(x + 12, 354, 16, 16)).fill()
    let n = NSAttributedString(string: "\(i + 1)", attributes: [
      .font: NSFont.systemFont(ofSize: 10, weight: .bold), .foregroundColor: NSColor.white])
    let ns = n.size()
    n.draw(at: NSPoint(x: x + 20 - ns.width / 2, y: H - 362 - ns.height / 2))
    let ts = t.size()
    t.draw(at: NSPoint(x: x + 35, y: H - 362 - ts.height / 2))
    x += widths[i] + 8
  }

  NSGraphicsContext.current = nil
  let name = scale == 1 ? "fondo.png" : "fondo@2x.png"
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out).appendingPathComponent(name))
}
