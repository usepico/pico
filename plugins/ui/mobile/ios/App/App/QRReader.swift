import CoreImage

// Reads the text of a QR code in a picture. Vision cannot: its barcode request fails in the iOS 18.3
// simulator with "Could not create inference context".
struct QRReader {
    private let detector = CIDetector(
        ofType: CIDetectorTypeQRCode,
        context: nil,
        options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]
    )

    func text(in image: CIImage) -> String? {
        detector?.features(in: image).lazy.compactMap { ($0 as? CIQRCodeFeature)?.messageString }.first
    }
}
