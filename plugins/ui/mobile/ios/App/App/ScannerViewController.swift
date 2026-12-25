import AVFoundation
import UIKit

// Shows what the camera sees until a frame holds a QR code or the user cancels, and answers the code's
// text, or nil after a cancel.
final class ScannerViewController: UIViewController, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let session = AVCaptureSession()
    private let frames = DispatchQueue(label: "com.usepico.pico.scanner")
    private let reader = QRReader()
    private let preview: AVCaptureVideoPreviewLayer
    private let rotation: AVCaptureDevice.RotationCoordinator
    private var answer: ((String?) -> Void)?

    init(camera: AVCaptureDevice, answer: @escaping (String?) -> Void) throws {
        let input = try AVCaptureDeviceInput(device: camera)
        preview = AVCaptureVideoPreviewLayer(session: session)
        rotation = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: preview)
        self.answer = answer
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        let output = AVCaptureVideoDataOutput()
        output.setSampleBufferDelegate(self, queue: frames)
        session.addInput(input)
        session.addOutput(output)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        preview.videoGravity = .resizeAspectFill
        view.layer.addSublayer(preview)

        var configuration = UIButton.Configuration.filled()
        configuration.title = "Cancel"
        let cancel = UIButton(configuration: configuration, primaryAction: UIAction { [weak self] _ in
            self?.finish(nil)
        })
        cancel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(cancel)
        NSLayoutConstraint.activate([
            cancel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            cancel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
            cancel.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        frames.async { [session] in session.startRunning() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview.frame = view.bounds
        preview.connection?.videoRotationAngle = rotation.videoRotationAngleForHorizonLevelPreview
    }

    func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        guard let frame = CMSampleBufferGetImageBuffer(sampleBuffer),
              let text = reader.text(in: CIImage(cvPixelBuffer: frame)) else { return }
        DispatchQueue.main.async { self.finish(text) }
    }

    // Frames after the first one with a code still arrive until the session has stopped.
    private func finish(_ text: String?) {
        guard let answer else { return }
        self.answer = nil
        frames.async { [session] in session.stopRunning() }
        dismiss(animated: true) { answer(text) }
    }
}
