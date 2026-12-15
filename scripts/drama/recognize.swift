// 对 FFmpeg 每秒采样的字幕区域执行离线识别，输出 UTF-8 SRT。
import Foundation
import Vision

let root = URL(fileURLWithPath: CommandLine.arguments[1])
let frames = try FileManager.default.contentsOfDirectory(atPath: root.path).filter { $0.hasSuffix(".jpg") }.sorted()
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "zh-Hant"]
request.usesLanguageCorrection = false
func stamp(_ n:Int) -> String { String(format:"%02d:%02d:%02d,000",n/3600,n/60%60,n%60) }
var previous = ""
var start = 0
var index = 0
func emit(_ end:Int){
    if previous.isEmpty { return }
    index += 1
    print("\(index)\n\(stamp(start)) --> \(stamp(end))\n\(previous)\n")
}
for (i, frame) in frames.enumerated() {
    let text: String = try autoreleasepool {
        try VNImageRequestHandler(url:root.appendingPathComponent(frame)).perform([request])
        let lines = (request.results ?? []).sorted { $0.boundingBox.midY < $1.boundingBox.midY }
        for observation in lines where abs(observation.boundingBox.midX-0.5)<0.24 {
            guard let best = observation.topCandidates(1).first, best.confidence > 0.25 else { continue }
            let value=best.string.replacingOccurrences(of:" ",with:"")
            if value.range(of:"[一-鿿]",options:.regularExpression) != nil { return value }
        }
        return ""
    }
    if text != previous {
        emit(i)
        start=i
        previous=text
    }
}
emit(frames.count)
