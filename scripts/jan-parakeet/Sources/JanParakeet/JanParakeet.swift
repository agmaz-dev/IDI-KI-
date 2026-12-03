import FluidAudio
import Foundation

private struct Request: Decodable {
    let type: String
    let wav: Data?
}

private enum WorkerError: Error {
    case missingAudio
    case missingModels
}

@main
struct JanParakeet {
    static func main() async throws {
        AppLogger.minimumLevel = .warning
        let args = CommandLine.arguments
        guard args.count == 2 || (args.count == 3 && args[2] == "--prepare") else {
            throw WorkerError.missingModels
        }
        let directory = URL(fileURLWithPath: args[1], isDirectory: true)
        if args.count == 3 {
            _ = try await AsrModels.download(to: directory, version: .v3, encoderPrecision: .int8V2)
            return
        }

        let manager = AsrManager()
        var loaded = false
        let temporaryDirectory = FileManager.default.temporaryDirectory
            .appendingPathComponent("jan-parakeet-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: temporaryDirectory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: temporaryDirectory) }
        let audioFile = temporaryDirectory.appendingPathComponent("dictation.wav")

        while let line = readLine() {
            var warming = false
            do {
                let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
                warming = request.type == "warm"
                if !loaded {
                    let models = try AsrModels.loadLocal(from: directory, version: .v3, encoderPrecision: .int8V2)
                    try await manager.loadModels(models)
                    loaded = true
                }
                if warming { continue }
                guard request.type == "dictate", let audio = request.wav else { throw WorkerError.missingAudio }
                try audio.write(to: audioFile)
                defer { try? FileManager.default.removeItem(at: audioFile) }
                var decoder = TdtDecoderState.make()
                let result = try await manager.transcribe(audioFile, decoderState: &decoder, language: .german)
                try reply(["text": result.text])
            } catch {
                if !warming {
                    let message = error is WorkerError
                        ? "Parakeet konnte die Modelldateien oder die Aufnahme nicht laden."
                        : "Parakeet konnte die Aufnahme nicht verarbeiten: \(error.localizedDescription)"
                    try reply(["error": message])
                }
            }
        }
    }

    private static func reply(_ value: [String: String]) throws {
        var line = try JSONEncoder().encode(value)
        line.append(10)
        try FileHandle.standardOutput.write(contentsOf: line)
    }
}
