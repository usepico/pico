// Compiled with the app's QRReader.swift. "draw <text> <file>" writes a picture of a QR code, and
// "read <file>" prints the text QRReader finds in a picture, or exits 1.
import CoreImage
import Foundation

let arguments = CommandLine.arguments
let context = CIContext()

switch arguments[1] {
case "draw":
    let code = CIFilter(name: "CIQRCodeGenerator", parameters: ["inputMessage": Data(arguments[2].utf8)])!
        .outputImage!.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
    let paper = CIImage(color: .white).cropped(to: code.extent.insetBy(dx: -64, dy: -64))
    try context.writePNGRepresentation(
        of: code.composited(over: paper),
        to: URL(filePath: arguments[3]),
        format: .RGBA8,
        colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
case "read":
    guard let text = QRReader().text(in: CIImage(contentsOf: URL(filePath: arguments[2]))!) else { exit(1) }
    print(text)
default:
    exit(2)
}
