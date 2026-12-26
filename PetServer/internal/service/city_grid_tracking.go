package service

import "petserver/internal/model"

// 与小程序 utils/run-tracking.js 使用相同的计时、定位和速度阈值。
const (
	cityGridDwellMS           = 20000
	cityGridCellClaimMeters   = 30
	cityGridDwellMaxGapMS     = 10000
	cityGridMaxAccuracyMeters = 50
	cityGridSpeedWindowMS     = 6000
	cityGridMinSpeedWindowMS  = 3000
	cityGridMaxSpeedMPS       = 5 // 18 公里/小时
	cityGridMaxStepSpeedMPS   = 12
	cityGridMinMovementMeters = 5
	cityGridMinMovingSpeedMPS = 0.4 // 约 1.44 公里/小时，过滤静止 GPS 漂移
	cityGridAnchorResetMeters = 2
)

type cityGridTracking struct {
	city           string
	speedSamples   []model.CityGridPoint
	distanceAnchor model.CityGridPoint
	anchorMovingMS int64
	cell           model.CityGridCoordinate
	cellSince      int64
	cellAnchor     model.CityGridPoint
	cellDistance   float64
}

func (t *cityGridTracking) add(point model.CityGridPoint) (float64, int64, int64, *model.CityGridCoordinate) {
	if point.Accuracy == nil || !(*point.Accuracy > 0 && *point.Accuracy <= cityGridMaxAccuracyMeters) {
		*t = cityGridTracking{city: t.city}
		return 0, 0, 0, nil
	}

	cell := cityGridCellOfCity(t.city, point.Latitude, point.Longitude)
	var gap int64
	if len(t.speedSamples) > 0 {
		gap = point.TimestampMS - t.speedSamples[len(t.speedSamples)-1].TimestampMS
	}
	if len(t.speedSamples) == 0 || point.SegmentStart || gap > cityGridDwellMaxGapMS {
		t.speedSamples = append(t.speedSamples[:0], point)
		t.distanceAnchor = point
		t.anchorMovingMS = 0
		t.cell, t.cellSince = cell, point.TimestampMS
		t.cellAnchor, t.cellDistance = point, 0
		return 0, 0, 0, nil
	}

	previous := t.speedSamples[len(t.speedSamples)-1]
	stepDistance := cityGridDistance(previous, point)
	windowStart := point.TimestampMS - cityGridSpeedWindowMS
	for len(t.speedSamples) > 1 && t.speedSamples[1].TimestampMS <= windowStart {
		t.speedSamples = t.speedSamples[1:]
	}
	anchor := t.speedSamples[0]
	windowMS := point.TimestampMS - anchor.TimestampMS
	t.speedSamples = append(t.speedSamples, point)
	if stepDistance*1000 > cityGridMaxStepSpeedMPS*float64(gap) ||
		(windowMS >= cityGridMinSpeedWindowMS &&
			cityGridDistance(anchor, point)*1000 > cityGridMaxSpeedMPS*float64(windowMS)) {
		t.cellSince = 0
		t.cellDistance = 0
		t.distanceAnchor = point
		t.cellAnchor = point
		t.anchorMovingMS = 0
		return 0, 0, 0, nil
	}

	if t.cellSince == 0 || t.cell != cell {
		t.cell, t.cellSince = cell, point.TimestampMS
		t.cellAnchor, t.cellDistance = point, 0
	} else {
		cellStep := cityGridDistance(t.cellAnchor, point)
		if cellStep >= cityGridMinMovementMeters {
			t.cellDistance += cellStep
			t.cellAnchor = point
		}
	}
	if stepDistance*1000 >= cityGridMinMovingSpeedMPS*float64(gap) {
		t.anchorMovingMS += gap
	}
	distance := cityGridDistance(t.distanceAnchor, point)
	movingElapsed := int64(0)
	if distance >= cityGridMinMovementMeters {
		t.distanceAnchor = point
		if t.anchorMovingMS > 0 {
			movingElapsed = t.anchorMovingMS
		} else {
			movingElapsed = gap
		}
		t.anchorMovingMS = 0
	} else {
		if distance < cityGridAnchorResetMeters {
			t.anchorMovingMS = 0
		}
		distance = 0
	}
	if point.TimestampMS-t.cellSince < cityGridDwellMS && t.cellDistance < cityGridCellClaimMeters {
		return distance, gap, movingElapsed, nil
	}
	return distance, gap, movingElapsed, &cell
}
