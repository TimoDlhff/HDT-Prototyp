import AVFoundation
import AudioToolbox
import Capacitor
import CoreImage
import QuartzCore
import UIKit
import WebKit

@objc(HdtDevice)
public class HdtDevice: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HdtDevice"
    public let jsName = "HdtDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "vibrate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playSignal", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getTorchAvailability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setTorchEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startCameraSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopCameraSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "captureCameraFrame", returnType: CAPPluginReturnPromise)
    ]

    private var hapticWorkItems: [DispatchWorkItem] = []
    private var signalPlayer: AVAudioPlayer?
    private var captureSession: AVCaptureSession?
    private var captureDevice: AVCaptureDevice?
    private var videoOutput: AVCaptureVideoDataOutput?
    private var previewView: CameraPreviewView?
    private var savedWebViewIsOpaque = true
    private var savedWebViewBackgroundColor: UIColor?
    private var savedScrollViewBackgroundColor: UIColor?
    private var didModifyWebView = false
    private var latestFrameData: Data?
    private var latestFrameWidth = 0
    private var latestFrameHeight = 0
    private var lastFrameEncodedAt: CFTimeInterval = 0
    private let minFrameInterval: CFTimeInterval = 0.12
    private let frameQueue = DispatchQueue(label: "de.hdt.camera.frames")
    private let frameLock = NSLock()
    private let ciContext = CIContext(options: nil)

    @objc public func vibrate(_ call: CAPPluginCall) {
        cancelScheduledHaptics()

        let pattern = call.getArray("pattern", NSNumber.self)?.map { max(0, $0.intValue) }
        let duration = call.getInt("duration") ?? 35
        let hapticPattern = pattern?.isEmpty == false ? pattern! : [max(1, duration)]
        var delay = 0

        for (index, step) in hapticPattern.enumerated() {
            if index % 2 == 0 {
                let workItem = DispatchWorkItem { [weak self] in
                    self?.fireHaptic(duration: step)
                }

                hapticWorkItems.append(workItem)
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delay), execute: workItem)
            }

            delay += step
        }

        call.resolve()
    }

    @objc public func cancel(_ call: CAPPluginCall) {
        cancelScheduledHaptics()
        call.resolve()
    }

    @objc public func playSignal(_ call: CAPPluginCall) {
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try AVAudioSession.sharedInstance().setActive(true)

            signalPlayer = try AVAudioPlayer(data: makeSignalWavData())
            signalPlayer?.prepareToPlay()
            signalPlayer?.play()
            call.resolve()
        } catch {
            call.reject("Signalton konnte nicht abgespielt werden.", nil, error)
        }
    }

    @objc public func getTorchAvailability(_ call: CAPPluginCall) {
        let device = activeCameraDevice()
        call.resolve([
            "available": device?.hasTorch == true,
            "enabled": device?.torchMode == .on
        ])
    }

    @objc public func setTorchEnabled(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false

        guard let device = activeCameraDevice(), device.hasTorch else {
            call.reject("Blitz wird von diesem Geraet nicht unterstuetzt.")
            return
        }

        do {
            try device.lockForConfiguration()
            defer { device.unlockForConfiguration() }

            if enabled {
                try device.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel)
            } else {
                device.torchMode = .off
            }

            call.resolve([
                "available": true,
                "enabled": device.torchMode == .on
            ])
        } catch {
            call.reject("Blitz konnte nicht geschaltet werden.", nil, error)
        }
    }

    @objc public func startCameraSession(_ call: CAPPluginCall) {
        AVCaptureDevice.requestAccess(for: .video) { granted in
            guard granted else {
                call.reject("Kamerazugriff verweigert.")
                return
            }

            DispatchQueue.main.async {
                do {
                    try self.configureCameraSession()
                    call.resolve([
                        "available": self.captureDevice?.hasTorch == true,
                        "enabled": self.captureDevice?.torchMode == .on,
                        "width": 720,
                        "height": 1280
                    ])
                } catch {
                    call.reject("Kamera konnte nicht gestartet werden.", nil, error)
                }
            }
        }
    }

    @objc public func stopCameraSession(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stopCameraSessionInternal()
            call.resolve()
        }
    }

    @objc public func captureCameraFrame(_ call: CAPPluginCall) {
        frameLock.lock()
        let frameData = latestFrameData
        let frameWidth = latestFrameWidth
        let frameHeight = latestFrameHeight
        frameLock.unlock()

        guard let frameData else {
            call.reject("Kein Kamerabild verfuegbar.")
            return
        }

        call.resolve([
            "dataUrl": "data:image/jpeg;base64,\(frameData.base64EncodedString())",
            "width": frameWidth,
            "height": frameHeight
        ])
    }

    private func portraitCIImage(from pixelBuffer: CVPixelBuffer) -> CIImage {
        // Die Rueckkamera liefert den Buffer im Querformat des Sensors.
        // Genau eine 90deg-Drehung nach rechts ergibt das aufrechte Hochformat.
        return CIImage(cvPixelBuffer: pixelBuffer).oriented(.right)
    }

    private func configureCameraSession() throws {
        stopCameraSessionInternal()

        let session = AVCaptureSession()
        session.beginConfiguration()
        if session.canSetSessionPreset(.hd1280x720) {
            session.sessionPreset = .hd1280x720
        } else if session.canSetSessionPreset(.high) {
            session.sessionPreset = .high
        }

        guard let device = backCameraDevice() else {
            throw NSError(
                domain: "HdtDevice",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Keine Rueckkamera gefunden."]
            )
        }

        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else {
            throw NSError(
                domain: "HdtDevice",
                code: 2,
                userInfo: [NSLocalizedDescriptionKey: "Kameraeingang konnte nicht hinzugefuegt werden."]
            )
        }
        session.addInput(input)

        let output = AVCaptureVideoDataOutput()
        output.videoSettings = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
        ]
        output.alwaysDiscardsLateVideoFrames = true
        output.setSampleBufferDelegate(self, queue: frameQueue)

        guard session.canAddOutput(output) else {
            throw NSError(
                domain: "HdtDevice",
                code: 3,
                userInfo: [NSLocalizedDescriptionKey: "Kameraausgang konnte nicht hinzugefuegt werden."]
            )
        }
        session.addOutput(output)

        // Die Orientierung wird bewusst NICHT auf der Connection gesetzt.
        // Die Drehung ins Hochformat passiert genau einmal in portraitCIImage(),
        // damit das Bild nicht doppelt rotiert wird.

        session.commitConfiguration()

        captureSession = session
        captureDevice = device
        videoOutput = output

        attachPreviewLayer(for: session)

        DispatchQueue.global(qos: .userInitiated).async {
            session.startRunning()
        }
    }

    // attachPreviewLayer/detachPreviewLayer fassen UIKit an und werden nur vom
    // Main-Thread aufgerufen (configureCameraSession und stopCameraSession laufen
    // beide ueber DispatchQueue.main).
    private func attachPreviewLayer(for session: AVCaptureSession) {
        guard let webView = self.bridge?.webView, let parent = webView.superview else {
            return
        }

        let preview = CameraPreviewView(frame: parent.bounds)
        preview.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        preview.backgroundColor = .black
        preview.previewLayer.session = session
        preview.previewLayer.videoGravity = .resizeAspectFill

        if let connection = preview.previewLayer.connection,
           connection.isVideoOrientationSupported {
            connection.videoOrientation = .portrait
        }

        // Native Vorschau hinter den WebView legen.
        parent.insertSubview(preview, belowSubview: webView)
        previewView = preview

        if !didModifyWebView {
            savedWebViewIsOpaque = webView.isOpaque
            savedWebViewBackgroundColor = webView.backgroundColor
            savedScrollViewBackgroundColor = webView.scrollView.backgroundColor
            didModifyWebView = true
        }

        // WebView transparent schalten, damit die native Vorschau durchscheint.
        // Die Web-Oberflaeche (Buttons, Rahmen, Overlays) bleibt sichtbar.
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
    }

    private func detachPreviewLayer() {
        previewView?.removeFromSuperview()
        previewView = nil

        guard didModifyWebView else {
            return
        }

        if let webView = self.bridge?.webView {
            webView.isOpaque = savedWebViewIsOpaque
            webView.backgroundColor = savedWebViewBackgroundColor
            webView.scrollView.backgroundColor = savedScrollViewBackgroundColor
        }

        didModifyWebView = false
    }

    private func stopCameraSessionInternal() {
        detachPreviewLayer()

        if let device = captureDevice, device.hasTorch, device.torchMode != .off {
            try? device.lockForConfiguration()
            device.torchMode = .off
            device.unlockForConfiguration()
        }

        captureSession?.stopRunning()
        captureSession = nil
        captureDevice = nil
        videoOutput = nil

        frameLock.lock()
        latestFrameData = nil
        latestFrameWidth = 0
        latestFrameHeight = 0
        frameLock.unlock()

        lastFrameEncodedAt = 0
    }

    private func activeCameraDevice() -> AVCaptureDevice? {
        captureDevice ?? backCameraDevice()
    }

    private func cancelScheduledHaptics() {
        hapticWorkItems.forEach { $0.cancel() }
        hapticWorkItems.removeAll()
    }

    private func fireHaptic(duration: Int) {
        if duration >= 80 {
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            return
        }

        if #available(iOS 13.0, *) {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred(intensity: 0.85)
        } else {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }
    }

    private func backCameraDevice() -> AVCaptureDevice? {
        AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
            ?? AVCaptureDevice.default(for: .video)
    }

    private func makeSignalWavData() -> Data {
        let sampleRate = 44_100
        let duration = 0.24
        let sampleCount = Int(Double(sampleRate) * duration)
        let dataSize = sampleCount * 2
        var data = Data()

        data.append("RIFF".data(using: .ascii)!)
        data.append(UInt32(36 + dataSize).littleEndianData)
        data.append("WAVEfmt ".data(using: .ascii)!)
        data.append(UInt32(16).littleEndianData)
        data.append(UInt16(1).littleEndianData)
        data.append(UInt16(1).littleEndianData)
        data.append(UInt32(sampleRate).littleEndianData)
        data.append(UInt32(sampleRate * 2).littleEndianData)
        data.append(UInt16(2).littleEndianData)
        data.append(UInt16(16).littleEndianData)
        data.append("data".data(using: .ascii)!)
        data.append(UInt32(dataSize).littleEndianData)

        for sampleIndex in 0..<sampleCount {
            let progress = Double(sampleIndex) / Double(sampleCount)
            let frequency = progress < 0.42 ? 880.0 : 1320.0
            let envelope = min(1.0, progress / 0.08) * min(1.0, (1.0 - progress) / 0.2)
            let sample = sin(2.0 * .pi * frequency * Double(sampleIndex) / Double(sampleRate))
            let value = Int16(max(-1.0, min(1.0, sample * envelope * 0.38)) * Double(Int16.max))
            data.append(value.littleEndianData)
        }

        return data
    }
}

extension HdtDevice: AVCaptureVideoDataOutputSampleBufferDelegate {
    public func captureOutput(
        _ output: AVCaptureOutput,
        didOutput sampleBuffer: CMSampleBuffer,
        from connection: AVCaptureConnection
    ) {
        // Frames gedrosselt verarbeiten, damit CPU/Encoder nicht ueberlastet werden.
        // Diese Methode laeuft seriell auf frameQueue; lastFrameEncodedAt braucht kein Lock.
        let now = CACurrentMediaTime()
        if now - lastFrameEncodedAt < minFrameInterval {
            return
        }
        lastFrameEncodedAt = now

        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            return
        }

        // Wichtig: kein CVPixelBuffer wird ueber diesen Aufruf hinaus gehalten.
        // Direkt enkodieren, damit der Buffer in den Pool zurueckkehren kann.
        let image = portraitCIImage(from: pixelBuffer)
        let frameWidth = Int(image.extent.width.rounded())
        let frameHeight = Int(image.extent.height.rounded())

        guard
            frameWidth > 0,
            frameHeight > 0,
            let cgImage = ciContext.createCGImage(image, from: image.extent)
        else {
            return
        }

        let uiImage = UIImage(cgImage: cgImage, scale: 1, orientation: .up)
        guard let jpeg = uiImage.jpegData(compressionQuality: 0.7) else {
            return
        }

        frameLock.lock()
        latestFrameData = jpeg
        latestFrameWidth = frameWidth
        latestFrameHeight = frameHeight
        frameLock.unlock()
    }
}

private extension FixedWidthInteger {
    var littleEndianData: Data {
        var value = littleEndian
        return Data(bytes: &value, count: MemoryLayout<Self>.size)
    }
}

/// UIView, deren Backing-Layer direkt eine AVCaptureVideoPreviewLayer ist.
/// Dadurch passt sich die Vorschau-Ebene automatisch der View-Groesse an
/// (ueber die autoresizingMask der View) - kein manuelles Layout noetig.
final class CameraPreviewView: UIView {
    override class var layerClass: AnyClass {
        AVCaptureVideoPreviewLayer.self
    }

    var previewLayer: AVCaptureVideoPreviewLayer {
        // Sicherer Cast: layerClass ist oben auf AVCaptureVideoPreviewLayer festgelegt.
        guard let previewLayer = layer as? AVCaptureVideoPreviewLayer else {
            fatalError("layerClass muss AVCaptureVideoPreviewLayer sein.")
        }
        return previewLayer
    }
}
