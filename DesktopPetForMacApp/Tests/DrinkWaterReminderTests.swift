import XCTest
@testable import DesktopPetForMacApp

final class DrinkWaterReminderTests: XCTestCase {
    func testCustomIntervalAcceptsWhitespaceAndFullWidthDigits() {
        XCTAssertEqual(DrinkWaterReminderConfiguration.parseInterval(" 20 "), 20)
        XCTAssertEqual(DrinkWaterReminderConfiguration.parseInterval("１５"), 15)
        XCTAssertEqual(DrinkWaterReminderConfiguration.parseInterval("1"), 1)
        XCTAssertEqual(DrinkWaterReminderConfiguration.parseInterval("120"), 120)
    }

    func testCustomIntervalRejectsEmptyNonNumericAndOutOfRangeValues() {
        for input in ["", "   ", "abc", "1.5", "0", "-1", "121"] {
            XCTAssertNil(DrinkWaterReminderConfiguration.parseInterval(input), "Should reject: \(input)")
        }
    }
}
