import CoreGraphics
import Foundation
import Vision

struct TextLine: Encodable {
    let text: String
    let box: [CGFloat]
}

struct OCRPage: Encodable {
    let page: Int
    let lines: [TextLine]
}

let args = CommandLine.arguments
guard (2...4).contains(args.count),
      let document = CGPDFDocument(URL(fileURLWithPath: args[1]) as CFURL) else {
    fatalError("Usage: ocr.swift textbook.pdf [first-page [last-page]]")
}
let first = args.count > 2 ? Int(args[2]) ?? 0 : 1
let last = args.count > 3 ? Int(args[3]) ?? 0 : document.numberOfPages
guard first > 0, last >= first, last <= document.numberOfPages else {
    fatalError("Invalid PDF page range")
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.usesLanguageCorrection = false
request.minimumTextHeight = 0.006

func recognize(_ pageNumber: Int) throws -> OCRPage {
    guard let page = document.page(at: pageNumber) else { fatalError("Missing page \(pageNumber)") }
    let box = page.getBoxRect(.cropBox)
    let rotated = page.rotationAngle % 180 != 0
    let scale = 2.75
    let pageWidth = rotated ? box.height : box.width
    let pageHeight = rotated ? box.width : box.height
    let width = Int(ceil(pageWidth * scale))
    let height = Int(ceil(pageHeight * scale))
    let target = CGRect(x: 0, y: 0, width: pageWidth, height: pageHeight)
    guard let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else { fatalError("Cannot render page \(pageNumber)") }
    context.setFillColor(gray: 1, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    context.scaleBy(x: CGFloat(width) / pageWidth, y: CGFloat(height) / pageHeight)
    context.concatenate(page.getDrawingTransform(.cropBox, rect: target, rotate: 0, preserveAspectRatio: false))
    context.drawPDFPage(page)
    guard let image = context.makeImage() else { fatalError("Cannot read rendered page \(pageNumber)") }
    try VNImageRequestHandler(cgImage: image).perform([request])
    let lines = (request.results ?? []).compactMap { observation -> TextLine? in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let rect = observation.boundingBox
        return TextLine(text: candidate.string, box: [rect.minX, 1 - rect.maxY, rect.maxX, 1 - rect.minY])
    }
    return OCRPage(page: pageNumber, lines: lines)
}

let pages = try (first...last).map { page in try autoreleasepool { try recognize(page) } }
FileHandle.standardOutput.write(try JSONEncoder().encode(pages))
