const Attendance = require("../models/Attendance");
const LoginSession = require("../models/LoginSession");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const ActivityAlert = require("../models/ActivityAlert");
const Leave = require("../models/Leave");
const moment = require("moment");
const { recordHeartbeat } = require("../utils/sessionMonitor");
const { getDistance } = require("../utils/geoUtils");

// @desc    Heartbeat from employee browser
// @route   POST /api/attendance/heartbeat
// @access  Private
const postHeartbeat = async (req, res) => {
    const { sessionId, hasInteraction, interactionTimestamp, interactionType } = req.body;

    if (!sessionId) {
        return res.status(400).json({ message: "Session ID is required for heartbeat" });
    }

    try {
        const session = await recordHeartbeat(sessionId, {
            hasInteraction: Boolean(hasInteraction),
            interactionTimestamp,
            interactionType,
        });

        if (!session) {
            return res.status(404).json({ message: "Active session not found or has ended", isActive: false });
        }

        res.json({
            success: true,
            sessionId: session.sessionId,
            sessionStatus: session.sessionStatus,
            lastHeartbeat: session.lastHeartbeat,
            durationMinutes: session.durationMinutes,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Mark Check-In
// @route   POST /api/attendance/checkin
// @access  Private
const checkIn = async (req, res) => {
    const { location, sessionId } = req.body;
    const today = moment().format("YYYY-MM-DD");

    try {
        let attendance = await Attendance.findOne({
            user: req.user._id,
            date: today,
        });

        if (attendance && attendance.checkIn) {
            return res.status(400).json({ message: "Already checked in today" });
        }

        const checkInTime = moment();
        const lateThreshold = moment().set({ hour: 10, minute: 15, second: 0 });
        const status = checkInTime.isAfter(lateThreshold) ? "Late" : "Present";

        // Optional geofence verification if coordinates provided and geofence is enabled
        let loc = location;
        if (loc && loc.lat && loc.lng && process.env.OFFICE_LAT && process.env.OFFICE_LNG) {
            const officeLat = parseFloat(process.env.OFFICE_LAT);
            const officeLng = parseFloat(process.env.OFFICE_LNG);
            const officeRadius = parseFloat(process.env.OFFICE_RADIUS || 500);
            const dist = getDistance(loc.lat, loc.lng, officeLat, officeLng);
            loc.distanceFromOffice = Math.round(dist);
        }

        // Link active session if provided
        let sessionIds = [];
        if (sessionId) {
            const sess = await LoginSession.findOne({ sessionId, user: req.user._id });
            if (sess) sessionIds.push(sess._id);
        }

        if (attendance) {
            attendance.checkIn = checkInTime.toDate();
            attendance.status = status;
            if (loc) attendance.checkInLocation = loc;
            if (sessionIds.length > 0) attendance.sessions = sessionIds;
            await attendance.save();
        } else {
            attendance = await Attendance.create({
                user: req.user._id,
                date: today,
                checkIn: checkInTime.toDate(),
                checkInLocation: loc,
                status,
                sessions: sessionIds,
                shift: req.user.workingSchedule?.shiftName || "General Shift (09:30 - 18:30)",
            });
        }

        res.status(201).json(attendance);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Mark Check-Out
// @route   POST /api/attendance/checkout
// @access  Private
const checkOut = async (req, res) => {
    const { location } = req.body;
    const today = moment().format("YYYY-MM-DD");

    try {
        const attendance = await Attendance.findOne({
            user: req.user._id,
            date: today,
        });

        if (!attendance) {
            return res.status(400).json({ message: "No check-in record found for today" });
        }

        if (attendance.checkOut) {
            return res.status(400).json({ message: "Already checked out today" });
        }

        attendance.checkOut = new Date();
        if (location) attendance.checkOutLocation = location;

        // Calculate work duration in minutes
        const diff = attendance.checkOut - attendance.checkIn;
        attendance.workDuration = Math.max(0, Math.floor(diff / 1000 / 60));

        const updatedAttendance = await attendance.save();

        // WHEN EMPLOYEE PUNCHES OUT: Cleanly close login session & resolve all inactivity alerts!
        // No inactivity should ever be counted after employee has clocked out for the day!
        const now = attendance.checkOut;
        const ActivityAlert = require("../models/ActivityAlert");

        // 1. Mark employee's active sessions as logged_out
        const activeSessions = await LoginSession.find({
            user: req.user._id,
            isActive: true,
        });

        for (const sess of activeSessions) {
            sess.isActive = false;
            sess.logoutTime = now;
            sess.sessionStatus = "logged_out";
            sess.logoutReason = "explicit_logout";
            await sess.save();

            // 2. Auto-resolve any active inactivity alerts
            const alerts = await ActivityAlert.find({ session: sess._id, status: "active" });
            for (const al of alerts) {
                al.status = "resolved";
                al.resolvedAt = now;
                if (!al.inactiveTo) {
                    al.inactiveTo = now;
                }
                al.resolutionReason = "Employee punched out. Shift completed.";
                await al.save();
            }
        }

        // Broadcast to Admins that user has clocked out and session is closed
        try {
            const socket = require("../socket");
            const io = socket.getIO();
            io.emit("session-status-update", {
                userId: req.user._id,
                sessionStatus: "logged_out",
                logoutTime: now,
            });
            io.emit("attendance-update", {
                userId: req.user._id,
                checkOut: now,
                workDuration: attendance.workDuration,
            });
        } catch (e) {}

        res.json(updatedAttendance);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get logged in employee's own attendance history
// @route   GET /api/attendance/my
// @access  Private (Employee)
const getMyAttendance = async (req, res) => {
    try {
        const attendance = await Attendance.find({ user: req.user._id })
            .populate("sessions")
            .sort({ date: -1 });

        res.json(attendance);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// Helper: normalize an ActivityAlert into an inactivity interval with IST date key
const formatAlertInterval = (alert) => {
    const fromTime = alert.inactiveFrom || alert.lastHeartbeat || alert.alertTime;
    const toTime = alert.inactiveTo || alert.resolvedAt || (alert.status === "active" ? new Date() : alert.alertTime);
    const computedDuration = alert.inactivityDurationMinutes != null
        ? alert.inactivityDurationMinutes
        : Math.max(0, Math.round((new Date(toTime) - new Date(fromTime)) / 60000));
    const dateKey = moment(fromTime).utcOffset("+05:30").format("YYYY-MM-DD");

    return {
        _id: alert._id,
        date: dateKey,
        inactiveFrom: fromTime,
        inactiveTo: alert.inactiveTo || alert.resolvedAt || null,
        durationMinutes: computedDuration,
        status: alert.status,
        alertType: alert.alertType,
        resolutionReason: alert.resolutionReason || null,
        adminNotes: alert.adminNotes || "",
        acknowledged: Boolean(alert.acknowledged),
    };
};

// Helper: group ActivityAlerts into a map keyed by `${userId}_${YYYY-MM-DD}`
const buildAlertMapByUserDate = (alerts) => {
    const map = {};
    for (const alert of alerts) {
        const interval = formatAlertInterval(alert);
        const key = `${alert.user.toString()}_${interval.date}`;
        if (!map[key]) {
            map[key] = [];
        }
        map[key].push(interval);
    }
    return map;
};

// @desc    Get all attendance records (Admin only)
// @route   GET /api/attendance
// @access  Private/Admin
const getAllAttendance = async (req, res) => {
    try {
        const { employee, department, date, startDate, endDate, status } = req.query;
        let query = {};

        if (date) {
            query.date = date;
        } else if (startDate && endDate) {
            query.date = { $gte: startDate, $lte: endDate };
        }

        if (status && status !== "All") {
            query.status = status;
        }

        if (employee) {
            query.user = employee;
        }

        let userFilter = {};
        if (department && department !== "All") {
            userFilter.department = department;
        }

        let attendance = await Attendance.find(query)
            .populate({
                path: "user",
                select: "name email role employeeId department designation",
                populate: { path: "department", select: "name" },
            })
            .populate("sessions")
            .sort({ date: -1 });

        if (department && department !== "All") {
            attendance = attendance.filter(
                (a) => a.user && a.user.department && a.user.department._id.toString() === department
            );
        }

        // Attach per-day inactivity intervals & totals for each attendance record
        const userIds = [...new Set(attendance.map((a) => a.user?._id).filter(Boolean))];
        let alertsMap = {};
        if (userIds.length > 0 && attendance.length > 0) {
            const dates = attendance.map((a) => a.date).filter(Boolean).sort();
            const minDate = dates[0];
            const maxDate = dates[dates.length - 1];
            const rangeStart = moment.parseZone(`${minDate}T00:00:00+05:30`).toDate();
            const rangeEnd = moment.parseZone(`${maxDate}T23:59:59.999+05:30`).toDate();

            const alerts = await ActivityAlert.find({
                user: { $in: userIds },
                $or: [
                    { inactiveFrom: { $gte: rangeStart, $lte: rangeEnd } },
                    { alertTime: { $gte: rangeStart, $lte: rangeEnd } },
                ],
            }).sort({ inactiveFrom: 1, alertTime: 1 });

            alertsMap = buildAlertMapByUserDate(alerts);
        }

        const enriched = attendance.map((a) => {
            const key = a.user?._id ? `${a.user._id.toString()}_${a.date}` : "";
            const intervals = key ? (alertsMap[key] || []) : [];
            const totalInactiveMinutes = intervals.reduce((sum, item) => sum + (item.durationMinutes || 0), 0);
            return {
                ...a.toObject(),
                totalInactiveMinutes,
                inactiveCount: intervals.length,
                inactivityIntervals: intervals,
            };
        });

        res.json(enriched);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get monthly employee-wise attendance & inactivity report (Admin only)
// @route   GET /api/attendance/monthly-report
// @access  Private/Admin
const getMonthlyAttendanceReport = async (req, res) => {
    try {
        const targetMonth = req.query.month && /^\d{4}-\d{2}$/.test(req.query.month)
            ? req.query.month
            : moment().utcOffset("+05:30").format("YYYY-MM");
        const { department, employee } = req.query;

        const firstDayStr = `${targetMonth}-01`;
        const monthMoment = moment(firstDayStr, "YYYY-MM-DD");
        const daysInMonth = monthMoment.daysInMonth();
        const lastDayStr = `${targetMonth}-${String(daysInMonth).padStart(2, "0")}`;
        const todayStr = moment().utcOffset("+05:30").format("YYYY-MM-DD");

        const rangeStart = moment.parseZone(`${firstDayStr}T00:00:00+05:30`).toDate();
        const rangeEnd = moment.parseZone(`${lastDayStr}T23:59:59.999+05:30`).toDate();

        // Build employee query (all non-admin staff, optionally filtered)
        const empQuery = { role: { $ne: "admin" } };
        if (employee) {
            empQuery._id = employee;
        }
        if (department && department !== "All") {
            empQuery.department = department;
        }

        const employees = await User.find(empQuery)
            .populate("department", "name")
            .select("name email role employeeId department designation workingSchedule status joinDate")
            .sort({ name: 1 });

        const empIds = employees.map((e) => e._id);

        const [attendanceRecords, approvedLeaves, alerts] = empIds.length > 0
            ? await Promise.all([
                Attendance.find({
                    user: { $in: empIds },
                    date: { $gte: firstDayStr, $lte: lastDayStr },
                }),
                Leave.find({
                    user: { $in: empIds },
                    status: "Approved",
                    startDate: { $lte: rangeEnd },
                    endDate: { $gte: rangeStart },
                }),
                ActivityAlert.find({
                    user: { $in: empIds },
                    $or: [
                        { inactiveFrom: { $gte: rangeStart, $lte: rangeEnd } },
                        { alertTime: { $gte: rangeStart, $lte: rangeEnd } },
                    ],
                }).sort({ inactiveFrom: 1, alertTime: 1 }),
            ])
            : [[], [], []];

        // Index attendance by userId_date
        const attendanceMap = {};
        for (const rec of attendanceRecords) {
            attendanceMap[`${rec.user.toString()}_${rec.date}`] = rec;
        }

        // Index approved leaves by userId_date
        const leaveMap = {};
        for (const lv of approvedLeaves) {
            const start = moment(lv.startDate).utcOffset("+05:30").startOf("day");
            const end = moment(lv.endDate).utcOffset("+05:30").startOf("day");
            const cursor = start.clone();
            while (cursor.isSameOrBefore(end)) {
                const dStr = cursor.format("YYYY-MM-DD");
                if (dStr >= firstDayStr && dStr <= lastDayStr) {
                    leaveMap[`${lv.user.toString()}_${dStr}`] = lv.leaveType || "Leave";
                }
                cursor.add(1, "day");
            }
        }

        // Index inactivity intervals by userId_date
        const alertsMap = buildAlertMapByUserDate(alerts);

        // Build days header metadata
        const daysHeader = [];
        for (let d = 1; d <= daysInMonth; d++) {
            const dateStr = `${targetMonth}-${String(d).padStart(2, "0")}`;
            const m = moment(dateStr, "YYYY-MM-DD");
            daysHeader.push({
                day: d,
                date: dateStr,
                weekday: m.format("ddd"),
                isWeekend: m.day() === 0, // Sunday
                isToday: dateStr === todayStr,
                isFuture: dateStr > todayStr,
            });
        }

        // Build per-employee report
        const report = employees.map((emp) => {
            const uid = emp._id.toString();
            const summary = {
                present: 0,
                late: 0,
                halfDay: 0,
                absent: 0,
                leave: 0,
                weekend: 0,
                totalWorkMinutes: 0,
                totalBreakMinutes: 0,
                totalInactiveMinutes: 0,
                totalInactiveAlerts: 0,
            };

            const days = daysHeader.map((dh) => {
                const key = `${uid}_${dh.date}`;
                const att = attendanceMap[key];
                const leaveType = leaveMap[key] || null;
                const intervals = alertsMap[key] || [];
                const dayInactiveMins = intervals.reduce((sum, item) => sum + (item.durationMinutes || 0), 0);

                let status;
                if (att) {
                    status = att.status || "Present";
                } else if (dh.isFuture) {
                    status = "Upcoming";
                } else if (leaveType) {
                    status = "Leave";
                } else if (dh.isWeekend) {
                    status = "Weekend";
                } else {
                    status = "Absent";
                }

                // Update summary counts
                if (status === "Present") summary.present += 1;
                else if (status === "Late") summary.late += 1;
                else if (status === "Half-Day") summary.halfDay += 1;
                else if (status === "Absent") summary.absent += 1;
                else if (status === "Leave") summary.leave += 1;
                else if (status === "Weekend") summary.weekend += 1;

                if (att?.workDuration) summary.totalWorkMinutes += att.workDuration;
                if (att?.totalBreakMinutes) summary.totalBreakMinutes += att.totalBreakMinutes;
                summary.totalInactiveMinutes += dayInactiveMins;
                summary.totalInactiveAlerts += intervals.length;

                return {
                    day: dh.day,
                    date: dh.date,
                    weekday: dh.weekday,
                    status,
                    attendanceId: att?._id || null,
                    checkIn: att?.checkIn || null,
                    checkOut: att?.checkOut || null,
                    workDuration: att?.workDuration || 0,
                    totalBreakMinutes: att?.totalBreakMinutes || 0,
                    breaks: att?.breaks || [],
                    shift: att?.shift || emp.workingSchedule?.shiftName || "General Shift",
                    leaveType,
                    totalInactiveMinutes: dayInactiveMins,
                    inactiveCount: intervals.length,
                    inactivityIntervals: intervals,
                };
            });

            return {
                employee: {
                    _id: emp._id,
                    name: emp.name,
                    employeeId: emp.employeeId || "Staff",
                    email: emp.email,
                    department: emp.department?.name || "General",
                    designation: emp.designation || "Employee",
                },
                summary,
                days,
            };
        });

        res.json({
            month: targetMonth,
            monthLabel: monthMoment.format("MMMM YYYY"),
            daysInMonth,
            today: todayStr,
            daysHeader,
            report,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get all login sessions with live status (Admin only)
// @route   GET /api/attendance/sessions
// @access  Private/Admin
const getAllSessions = async (req, res) => {
    try {
        const { status, employee, date } = req.query;
        let query = {};

        if (status && status !== "All") {
            query.sessionStatus = status;
        }

        if (employee) {
            query.user = employee;
        }

        if (date) {
            query.attendanceDate = date;
        }

        const sessions = await LoginSession.find(query)
            .populate({
                path: "user",
                select: "name email employeeId department designation role",
                populate: { path: "department", select: "name" },
            })
            .sort({ loginTime: -1 })
            .limit(100);

        res.json(sessions);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Submit Attendance Correction Request (Employee)
// @route   POST /api/attendance/correction
// @access  Private (Employee)
const requestCorrection = async (req, res) => {
    const { date, reason, proposedCheckIn, proposedCheckOut } = req.body;

    if (!date || !reason) {
        return res.status(400).json({ message: "Date and reason are required" });
    }

    try {
        let attendance = await Attendance.findOne({ user: req.user._id, date });

        if (!attendance) {
            // Create a placeholder record
            attendance = new Attendance({
                user: req.user._id,
                date,
                status: "Absent",
            });
        }

        attendance.correctionRequest = {
            requested: true,
            reason,
            proposedCheckIn: proposedCheckIn ? new Date(proposedCheckIn) : undefined,
            proposedCheckOut: proposedCheckOut ? new Date(proposedCheckOut) : undefined,
            status: "Pending",
        };

        await attendance.save();

        res.json({ message: "Attendance correction request submitted successfully", attendance });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Get all correction requests (Admin only)
// @route   GET /api/attendance/corrections
// @access  Private/Admin
const getCorrections = async (req, res) => {
    try {
        const corrections = await Attendance.find({
            "correctionRequest.requested": true,
        })
            .populate({
                path: "user",
                select: "name email employeeId department designation",
                populate: { path: "department", select: "name" },
            })
            .sort({ updatedAt: -1 });

        res.json(corrections);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Review Attendance Correction Request (Admin only)
// @route   PUT /api/attendance/corrections/:id
// @access  Private/Admin
const reviewCorrection = async (req, res) => {
    const { status, adminComment } = req.body; // Approved or Rejected

    if (!["Approved", "Rejected"].includes(status)) {
        return res.status(400).json({ message: "Status must be Approved or Rejected" });
    }

    try {
        const attendance = await Attendance.findById(req.params.id);
        if (!attendance) {
            return res.status(404).json({ message: "Attendance record not found" });
        }

        attendance.correctionRequest.status = status;
        attendance.correctionRequest.adminComment = adminComment || "";
        attendance.correctionRequest.reviewedBy = req.user._id;
        attendance.correctionRequest.reviewedAt = new Date();

        if (status === "Approved") {
            if (attendance.correctionRequest.proposedCheckIn) {
                attendance.checkIn = attendance.correctionRequest.proposedCheckIn;
            }
            if (attendance.correctionRequest.proposedCheckOut) {
                attendance.checkOut = attendance.correctionRequest.proposedCheckOut;
            }
            attendance.status = "Present";

            if (attendance.checkIn && attendance.checkOut) {
                const diff = attendance.checkOut.getTime() - attendance.checkIn.getTime();
                attendance.workDuration = Math.max(0, Math.floor(diff / 60000));
            }
        }

        await attendance.save();

        // Audit log
        await AuditLog.create({
            user: req.user._id,
            action: `ATTENDANCE_CORRECTION_${status.toUpperCase()}`,
            targetEntity: "Attendance",
            targetId: attendance._id.toString(),
            details: { employee: attendance.user, status, adminComment },
            ipAddress: req.ip || "127.0.0.1",
        });

        res.json({ message: `Correction request ${status.toLowerCase()} successfully`, attendance });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Export attendance to CSV (Admin only)
// @route   GET /api/attendance/export/csv
// @access  Private/Admin
const exportAttendanceCSV = async (req, res) => {
    try {
        const records = await Attendance.find()
            .populate({
                path: "user",
                select: "name email employeeId department designation",
                populate: { path: "department", select: "name" },
            })
            .sort({ date: -1 });

        let csv = "Employee ID,Name,Email,Department,Designation,Date,Check-In (IST),Check-Out (IST),Work Duration (Mins),Status,Shift\n";

        records.forEach((r) => {
            const empId = r.user?.employeeId || "N/A";
            const name = `"${r.user?.name || 'Unknown'}"`;
            const email = r.user?.email || "N/A";
            const dept = `"${r.user?.department?.name || 'General'}"`;
            const desig = `"${r.user?.designation || 'Staff'}"`;
            const date = r.date;
            const checkInIST = r.checkIn ? moment(r.checkIn).utcOffset("+05:30").format("YYYY-MM-DD hh:mm:ss A") : "N/A";
            const checkOutIST = r.checkOut ? moment(r.checkOut).utcOffset("+05:30").format("YYYY-MM-DD hh:mm:ss A") : "N/A";
            const duration = r.workDuration || 0;
            const status = r.status;
            const shift = `"${r.shift || 'General Shift'}"`;

            csv += `${empId},${name},${email},${dept},${desig},${date},${checkInIST},${checkOutIST},${duration},${status},${shift}\n`;
        });

        res.header("Content-Type", "text/csv");
        res.attachment(`attendance_report_${moment().format("YYYYMMDD_HHmmss")}.csv`);
        res.send(csv);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Start or End Break (Lunch / Tea / Short)
// @route   POST /api/attendance/break
// @access  Private
const toggleBreak = async (req, res) => {
    const { action, breakType, sessionId } = req.body; // action: 'start' | 'end'
    const today = moment().format("YYYY-MM-DD");
    const now = new Date();

    try {
        const attendance = await Attendance.findOne({
            user: req.user._id,
            date: today,
        });

        let session = null;
        if (sessionId) {
            session = await LoginSession.findOne({ sessionId, user: req.user._id });
        }

        if (action === "start") {
            const selectedType = breakType || "lunch";

            if (attendance) {
                if (attendance.isOnBreak) {
                    return res.status(400).json({ message: "You are already on a break" });
                }
                attendance.isOnBreak = true;
                attendance.currentBreakType = selectedType;
                attendance.breaks.push({
                    breakType: selectedType,
                    startTime: now,
                });
                await attendance.save();
            }

            if (session) {
                session.sessionStatus = "on_break";
                session.currentBreak = {
                    isOnBreak: true,
                    breakType: selectedType,
                    startTime: now,
                };
                session.breaks.push({
                    breakType: selectedType,
                    startTime: now,
                });
                await session.save();
            }

            // Socket notify admin
            try {
                const socket = require("../socket");
                const io = socket.getIO();
                io.emit("session-status-update", {
                    sessionId: session?.sessionId || null,
                    userId: req.user._id,
                    sessionStatus: "on_break",
                    breakType: selectedType,
                    isOnBreak: true,
                    startTime: now,
                });
            } catch (err) {}

            return res.json({
                success: true,
                message: `${selectedType === "lunch" ? "Lunch" : "Tea"} break started. Inactivity alerts paused.`,
                isOnBreak: true,
                currentBreakType: selectedType,
                breakStartTime: now,
                totalBreakMinutes: attendance?.totalBreakMinutes || session?.totalBreakMinutes || 0,
            });
        } else if (action === "end") {
            let breakMinutesAdded = 0;

            if (attendance && attendance.isOnBreak) {
                attendance.isOnBreak = false;
                const activeBreak = attendance.breaks.slice().reverse().find(b => !b.endTime);
                if (activeBreak) {
                    activeBreak.endTime = now;
                    const diffMs = Math.max(0, now - new Date(activeBreak.startTime));
                    activeBreak.durationMinutes = Math.round(diffMs / 60000);
                    breakMinutesAdded = activeBreak.durationMinutes;
                }
                attendance.totalBreakMinutes = attendance.breaks.reduce((acc, b) => acc + (b.durationMinutes || 0), 0);
                attendance.currentBreakType = null;
                await attendance.save();
            }

            if (session) {
                session.sessionStatus = "active";
                session.currentBreak = {
                    isOnBreak: false,
                    breakType: null,
                    startTime: null,
                };
                const sessActiveBreak = session.breaks.slice().reverse().find(b => !b.endTime);
                if (sessActiveBreak) {
                    sessActiveBreak.endTime = now;
                    const diffMs = Math.max(0, now - new Date(sessActiveBreak.startTime));
                    sessActiveBreak.durationMinutes = Math.round(diffMs / 60000);
                }
                session.totalBreakMinutes = session.breaks.reduce((acc, b) => acc + (b.durationMinutes || 0), 0);
                session.lastHeartbeat = now;
                await session.save();
            }

            // Socket notify admin
            try {
                const socket = require("../socket");
                const io = socket.getIO();
                io.emit("session-status-update", {
                    sessionId: session?.sessionId || null,
                    userId: req.user._id,
                    sessionStatus: "active",
                    isOnBreak: false,
                });
            } catch (err) {}

            return res.json({
                success: true,
                message: "Break ended. Work resumed.",
                isOnBreak: false,
                currentBreakType: null,
                totalBreakMinutes: attendance?.totalBreakMinutes || session?.totalBreakMinutes || 0,
            });
        } else {
            return res.status(400).json({ message: "Invalid action. Must be 'start' or 'end'." });
        }
    } catch (error) {
        return res.status(500).json({ message: error.message });
    }
};

// @desc    Get current break status
// @route   GET /api/attendance/break/status
// @access  Private
const getBreakStatus = async (req, res) => {
    const today = moment().format("YYYY-MM-DD");
    try {
        const attendance = await Attendance.findOne({
            user: req.user._id,
            date: today,
        });

        let isOnBreak = attendance?.isOnBreak || false;
        let currentBreakType = attendance?.currentBreakType || null;
        let totalBreakMinutes = attendance?.totalBreakMinutes || 0;
        let activeBreakStartTime = null;

        if (attendance?.breaks?.length > 0) {
            const activeBreak = attendance.breaks.slice().reverse().find(b => !b.endTime);
            if (activeBreak) {
                activeBreakStartTime = activeBreak.startTime;
            }
        }

        res.json({
            isOnBreak,
            currentBreakType,
            activeBreakStartTime,
            totalBreakMinutes,
            allowedBreakMinutes: 30,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Force Signout All Employees & Close Day (Admin only)
// @route   POST /api/attendance/signout-all
// @access  Private/Admin
const forceSignoutAll = async (req, res) => {
    try {
        const now = new Date();
        const ActivityAlert = require("../models/ActivityAlert");

        // 1. Mark all active sessions as logged_out
        const sessionRes = await LoginSession.updateMany(
            { isActive: true },
            {
                $set: {
                    isActive: false,
                    logoutTime: now,
                    sessionStatus: "logged_out",
                    logoutReason: "admin_revoked",
                },
            }
        );

        // 2. Resolve all active alerts
        const alertRes = await ActivityAlert.updateMany(
            { status: "active" },
            {
                $set: {
                    status: "resolved",
                    resolvedAt: now,
                    inactiveTo: now,
                    resolutionReason: "Admin force closed day / signout all",
                },
            }
        );

        // 3. Broadcast via Socket (Sessions logged out, attendance punch-out remains employee-controlled)
        try {
            const socket = require("../socket");
            const io = socket.getIO();
            io.emit("session-logout-all", { timestamp: now });
            io.emit("session-status-update", { sessionStatus: "logged_out" });
        } catch (e) {}

        res.json({
            success: true,
            message: "All employee login sessions have been signed out. Attendance punch out remains independent.",
            sessionsClosed: sessionRes.modifiedCount,
            alertsResolved: alertRes.modifiedCount,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Reset/Clear Today's Attendance & Clock-In for an Employee (Admin only)
// @route   POST or DELETE /api/attendance/reset-today/:identifier
// @access  Private/Admin
const resetEmployeeTodayAttendance = async (req, res) => {
    try {
        const { identifier } = req.params;
        const { clearType = "all" } = req.body || {}; // "all" | "punch_out_only"
        const today = moment().format("YYYY-MM-DD");

        // Find user by employeeId or name or ObjectId
        let user = null;
        if (identifier.match(/^[0-9a-fA-F]{24}$/)) {
            user = await User.findById(identifier);
        }
        if (!user) {
            user = await User.findOne({
                $or: [
                    { employeeId: identifier },
                    { name: new RegExp(`^${identifier}`, "i") }
                ]
            });
        }

        if (!user) {
            return res.status(404).json({ message: `Employee '${identifier}' not found` });
        }

        const socket = require("../socket");

        // If clearType is "punch_out_only", only clear the checkout so employee shift resumes
        if (clearType === "punch_out_only") {
            const attendance = await Attendance.findOne({ user: user._id, date: today });
            if (!attendance) {
                return res.status(400).json({ message: "No attendance record found for today to clear punch-out" });
            }

            attendance.checkOut = null;
            attendance.checkOutLocation = null;
            attendance.workDuration = 0;
            await attendance.save();

            // Re-activate login session
            const lastSession = await LoginSession.findOne({ user: user._id }).sort({ createdAt: -1 });
            if (lastSession) {
                lastSession.sessionStatus = "active";
                lastSession.logoutTime = null;
                lastSession.lastHeartbeat = new Date();
                await lastSession.save();
            }

            try {
                const io = socket.getIO();
                io.emit("attendance-reset", { userId: user._id, employeeId: user.employeeId, date: today, clearType: "punch_out_only" });
                io.emit("session-status-update", { userId: user._id, sessionStatus: "active" });
            } catch (e) {}

            return res.json({
                success: true,
                message: `Punch Out cleared for ${user.name}. Shift is now in progress again!`,
            });
        }

        // 1. Delete today's attendance record so they can punch in fresh
        const deletedAtt = await Attendance.deleteMany({
            user: user._id,
            date: today,
        });

        // 2. Clear any lingering sessions for today
        const clearedSessions = await LoginSession.deleteMany({
            user: user._id,
            $or: [
                { attendanceDate: today },
                { loginTime: { $gte: moment().startOf("day").toDate() } }
            ]
        });

        // 3. Clear any active alerts for today
        const ActivityAlert = require("../models/ActivityAlert");
        await ActivityAlert.deleteMany({
            user: user._id,
            alertTime: { $gte: moment().startOf("day").toDate() }
        });

        // Broadcast socket update
        try {
            const io = socket.getIO();
            io.emit("attendance-reset", { userId: user._id, employeeId: user.employeeId, date: today, clearType: "all" });
            io.emit("session-status-update", { userId: user._id, sessionStatus: "logged_out" });
        } catch (e) {}

        res.json({
            success: true,
            message: `Entire today's attendance record for ${user.name} (${user.employeeId}) has been cleared. Employee can now Clock In fresh!`,
            deletedRecords: deletedAtt.deletedCount,
            clearedSessions: clearedSessions.deletedCount,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Admin Edit Attendance (checkIn, checkOut, status, shift)
// @route   PUT /api/attendance/:id
// @access  Private/Admin
const adminUpdateAttendance = async (req, res) => {
    try {
        const { id } = req.params;
        const { checkIn, checkOut, status, shift } = req.body;

        const attendance = await Attendance.findById(id).populate("user", "name employeeId");
        if (!attendance) {
            return res.status(404).json({ message: "Attendance record not found" });
        }

        if (status) attendance.status = status;
        if (shift) attendance.shift = shift;

        if (checkIn !== undefined) {
            attendance.checkIn = checkIn ? new Date(checkIn) : null;
        }

        if (checkOut !== undefined) {
            attendance.checkOut = checkOut ? new Date(checkOut) : null;
        }

        // Recalculate duration if both present
        if (attendance.checkIn && attendance.checkOut) {
            const diff = new Date(attendance.checkOut) - new Date(attendance.checkIn);
            attendance.workDuration = Math.max(0, Math.floor(diff / 1000 / 60));
        } else {
            attendance.workDuration = 0;
        }

        await attendance.save();

        try {
            const socket = require("../socket");
            const io = socket.getIO();
            io.emit("attendance-updated", { attendanceId: attendance._id, userId: attendance.user?._id });
        } catch (e) {}

        res.json({
            success: true,
            message: "Attendance updated successfully",
            attendance,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

// @desc    Resume accidental punch out by employee themselves
// @route   POST /api/attendance/resume-shift
// @access  Private
const resumeShift = async (req, res) => {
    const today = moment().format("YYYY-MM-DD");
    try {
        const attendance = await Attendance.findOne({
            user: req.user._id,
            date: today,
        });

        if (!attendance) {
            return res.status(400).json({ message: "No attendance found for today" });
        }

        if (!attendance.checkOut) {
            return res.status(400).json({ message: "You have not punched out yet" });
        }

        // Clear checkOut to resume shift
        attendance.checkOut = null;
        attendance.checkOutLocation = null;
        attendance.workDuration = 0;
        await attendance.save();

        // Reactivate login session
        const lastSession = await LoginSession.findOne({ user: req.user._id }).sort({ createdAt: -1 });
        if (lastSession) {
            lastSession.sessionStatus = "active";
            lastSession.logoutTime = null;
            lastSession.lastHeartbeat = new Date();
            await lastSession.save();
        }

        try {
            const socket = require("../socket");
            const io = socket.getIO();
            io.emit("session-status-update", { userId: req.user._id, sessionStatus: "active" });
            io.emit("attendance-updated", { attendanceId: attendance._id, userId: req.user._id });
        } catch (e) {}

        res.json({
            success: true,
            message: "Accidental punch-out reversed! Your shift is back in progress.",
            attendance,
        });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

module.exports = {
    postHeartbeat,
    checkIn,
    checkOut,
    resumeShift,
    toggleBreak,
    getBreakStatus,
    getMyAttendance,
    getAllAttendance,
    getMonthlyAttendanceReport,
    getAllSessions,
    requestCorrection,
    getCorrections,
    reviewCorrection,
    exportAttendanceCSV,
    forceSignoutAll,
    resetEmployeeTodayAttendance,
    adminUpdateAttendance,
};
