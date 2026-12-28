import Foundation

final class CheckRunner {
    private var passed = 0
    private var failed = 0

    func check(_ condition: @autoclosure () -> Bool, _ message: String, file: StaticString = #file, line: UInt = #line) {
        if condition() {
            passed += 1
        } else {
            failed += 1
            print("FAIL \(file):\(line): \(message)")
        }
    }

    func equal<T: Equatable>(_ actual: T, _ expected: T, _ message: String = "", file: StaticString = #file, line: UInt = #line) {
        if actual == expected {
            passed += 1
        } else {
            failed += 1
            print("FAIL \(file):\(line): \(message) expected \(expected), got \(actual)")
        }
    }

    func equal(_ actual: Double, _ expected: Double, accuracy: Double = 0.001, _ message: String = "", file: StaticString = #file, line: UInt = #line) {
        if abs(actual - expected) <= accuracy {
            passed += 1
        } else {
            failed += 1
            print("FAIL \(file):\(line): \(message) expected \(expected), got \(actual)")
        }
    }

    func finish() -> Never {
        print("SuperfocusKitChecks: \(passed) passed, \(failed) failed")
        exit(failed == 0 ? 0 : 1)
    }
}
