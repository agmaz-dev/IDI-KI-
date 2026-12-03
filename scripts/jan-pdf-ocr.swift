import AppKit
import PDFKit
import Vision

func recognize(_ url: URL) throws -> String {
    guard let pdf = PDFDocument(url: url), !pdf.isLocked, pdf.pageCount > 0 else {
        throw NSError(domain: "PDF-Texterkennung", code: 1)
    }
    guard pdf.pageCount <= 100 else {
        throw NSError(domain: "PDF-Texterkennung", code: 2, userInfo: [
            NSLocalizedDescriptionKey: "PDF-Texterkennung unterstützt bis zu 100 Seiten pro Datei."
        ])
    }
    let pages = try (0..<pdf.pageCount).map { index in
        try autoreleasepool {
            guard let page = pdf.page(at: index) else { return "" }
            let embedded = page.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !embedded.isEmpty { return embedded }
            let thumbnail = page.thumbnail(of: CGSize(width: 2400, height: 2400), for: .cropBox)
            guard let image = thumbnail.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
                throw NSError(domain: "PDF-Texterkennung", code: 3)
            }
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.recognitionLanguages = ["de-DE"]
            request.usesLanguageCorrection = true
            try VNImageRequestHandler(cgImage: image).perform([request])
            return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
        }
    }
    return pages.joined(separator: "\n\n")
}

guard CommandLine.arguments.count == 2 else { exit(2) }
DispatchQueue.global().asyncAfter(deadline: .now() + 120) { exit(124) }
do {
    print(try recognize(URL(fileURLWithPath: CommandLine.arguments[1])))
} catch {
    FileHandle.standardError.write(Data(error.localizedDescription.utf8))
    exit(1)
}
