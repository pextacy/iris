import XCTest
@testable import IrisCore

/// spec/codec/golden.json must be reproduced byte-for-byte.
final class GoldenCodecTests: XCTestCase {
    let g = Fixtures.golden

    func testGoldenFileLoads() {
        XCTAssertEqual(g["codec"]?.stringValue, "I1")
        XCTAssertFalse((g["encode"]?.arrayValue ?? []).isEmpty)
        XCTAssertFalse((g["decode"]?.arrayValue ?? []).isEmpty)
    }

    func testCrcVectors() throws {
        let cases = try XCTUnwrap(g["crc"]?.arrayValue)
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            let input = try XCTUnwrap(c["input"]?.stringValue)
            let expected = try XCTUnwrap(c["crc16"]?.numberValue)
            XCTAssertEqual(Int(CRC.crc16CcittFalse(input)), Int(expected), "crc16(\(input))")
            XCTAssertEqual(CRC.crcChars(input), c["chars"]?.stringValue, "crcChars(\(input))")
        }
    }

    func testFoldVectors() throws {
        let cases = try XCTUnwrap(g["fold"]?.arrayValue)
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            let input = try XCTUnwrap(c["input"]?.stringValue)
            if let fa = c["foldAscii"]?.stringValue {
                XCTAssertEqual(Fold.foldAscii(input), fa, "foldAscii(\(input.debugDescription))")
            }
            if let fn = c["foldName"]?.stringValue {
                XCTAssertEqual(Fold.foldName(input), fn, "foldName(\(input.debugDescription))")
            }
        }
    }

    func testGeohashEncodeVectors() throws {
        let cases = try XCTUnwrap(g["geohash"]?["encode"]?.arrayValue)
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            let lat = try XCTUnwrap(c["lat"]?.numberValue), lon = try XCTUnwrap(c["lon"]?.numberValue)
            let p = Int(c["precision"]?.numberValue ?? 7)
            XCTAssertEqual(Geohash.encode(lat: lat, lon: lon, precision: p), c["hash"]?.stringValue, "geohash(\(lat),\(lon))")
        }
    }

    func testGeohashDecodeVectors() throws {
        let cases = try XCTUnwrap(g["geohash"]?["decode"]?.arrayValue)
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            let hash = try XCTUnwrap(c["hash"]?.stringValue)
            let box = try XCTUnwrap(Geohash.decode(hash), hash)
            XCTAssertEqual(box.lat, try XCTUnwrap(c["lat"]?.numberValue), accuracy: 1e-12, hash)
            XCTAssertEqual(box.lon, try XCTUnwrap(c["lon"]?.numberValue), accuracy: 1e-12, hash)
            XCTAssertEqual(box.latErr, try XCTUnwrap(c["latErr"]?.numberValue), accuracy: 1e-12, hash)
            XCTAssertEqual(box.lonErr, try XCTUnwrap(c["lonErr"]?.numberValue), accuracy: 1e-12, hash)
        }
    }

    func testGeohashRejectsInvalid() {
        XCTAssertNil(Geohash.encode(lat: 91, lon: 0))
        XCTAssertNil(Geohash.encode(lat: 0, lon: .nan))
        XCTAssertFalse(Geohash.isValid("sxk9g3a"))
        XCTAssertTrue(Geohash.isValid("sxk9g3w"))
    }

    func testEncodeVectors() throws {
        let cases = try XCTUnwrap(g["encode"]?.arrayValue)
        for c in cases {
            let id = c["id"]?.stringValue ?? "?"
            let input = try XCTUnwrap(c["input"], id)
            let exp = try XCTUnwrap(c["expected"], id)
            let result = StatusCodec.encode(raw: input)
            if exp["ok"]?.boolValue == true {
                guard case let .success(code) = result else {
                    XCTFail("\(id): expected ok, got \(String(describing: result.failure))"); continue
                }
                XCTAssertEqual(code, exp["code"]?.stringValue, id)
                if let len = exp["length"]?.numberValue { XCTAssertEqual(code.count, Int(len), id) }
                XCTAssertLessThanOrEqual(code.count, CodecConstants.codeMaxLength, id)
            } else {
                guard case let .failure(err) = result else {
                    XCTFail("\(id): expected \(exp["error"]?.stringValue ?? "?"), got \(String(describing: result.success))"); continue
                }
                XCTAssertEqual(err.code.rawValue, exp["error"]?.stringValue, id)
                if let field = exp["field"]?.stringValue { XCTAssertEqual(err.field, field, id) }
            }
        }
    }

    func testDecodeVectors() throws {
        let cases = try XCTUnwrap(g["decode"]?.arrayValue)
        for c in cases {
            let id = c["id"]?.stringValue ?? "?"
            let input = try XCTUnwrap(c["input"]?.stringValue, id)
            let exp = try XCTUnwrap(c["expected"], id)
            let result = StatusCodec.decode(input)
            if exp["ok"]?.boolValue == true {
                guard case let .success(d) = result else {
                    XCTFail("\(id): expected ok, got \(String(describing: result.failure))"); continue
                }
                XCTAssertEqual(d.code, exp["code"]?.stringValue, id)
                let want = try XCTUnwrap(Fixtures.fields(try XCTUnwrap(exp["fields"], id)), id)
                XCTAssertEqual(d.fields, want, id)
            } else {
                guard case let .failure(err) = result else {
                    XCTFail("\(id): expected \(exp["error"]?.stringValue ?? "?"), got \(String(describing: result.success))"); continue
                }
                XCTAssertEqual(err.code.rawValue, exp["error"]?.stringValue, id)
            }
        }
    }

    /// Every successful encode decodes back to itself (canonical round trip).
    func testEncodeDecodeRoundTrip() throws {
        for c in try XCTUnwrap(g["encode"]?.arrayValue) where c["expected"]?["ok"]?.boolValue == true {
            let code = try XCTUnwrap(c["expected"]?["code"]?.stringValue)
            let d = try XCTUnwrap(StatusCodec.decode(code).success, code)
            XCTAssertEqual(d.code, code)
            XCTAssertEqual(StatusCodec.encode(d.fields).success, code)
        }
    }

    func testDecodeAllFindsEveryCode() {
        let text = "a I1|U|T2611181605|CRX b I1|H|T2611181605|C2D garbage I1|S|T2611181605|CAA"
        let all = StatusCodec.decodeAll(text)
        XCTAssertEqual(all.map(\.code), ["I1|U|T2611181605|CRX", "I1|H|T2611181605|C2D"])
        XCTAssertTrue(StatusCodec.decodeAll("no codes here").isEmpty)
    }

    func testSmsBodyFitsBudget() {
        let code = "I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT"
        XCTAssertEqual(SMSBody.build(code: code, humanLine: "   "), code)
        XCTAssertEqual(SMSBody.build(code: code, humanLine: "Ayşe:  iyiyim\nsu lazım"), code + " Ayse: iyiyim su lazim")
        let long = SMSBody.build(code: code, humanLine: String(repeating: "yardım edin ", count: 30))
        XCTAssertLessThanOrEqual(long.count, SMSBody.budget)
        XCTAssertGreaterThanOrEqual(long.count, SMSBody.budget - 2)
        XCTAssertTrue(long.hasPrefix(code + " "))
        XCTAssertTrue(long.hasSuffix("..."))
        XCTAssertTrue(long.unicodeScalars.allSatisfy { $0.value >= 0x20 && $0.value <= 0x7E })
        // The code is never altered, so decode still works on the full body.
        XCTAssertEqual(StatusCodec.decode(long).success?.code, code)
    }
}
