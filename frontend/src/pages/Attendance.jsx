import React, { useState, useEffect, useCallback } from "react";
import API from "../api/axios";
import {
    Clock,
    MapPin,
    CheckCircle2,
    XCircle,
    Loader2,
    Filter,
    Download,
    AlertCircle,
    Calendar,
    Send,
    Eye,
    Check,
    X,
    Wifi,
    FileText,
    LogOut,
    ChevronLeft,
    ChevronRight,
    AlertTriangle,
    Coffee
} from "lucide-react";
import moment from "moment";
import { toast } from "react-hot-toast";
import * as XLSX from "xlsx";

const formatIST = (dateStr) => {
    if (!dateStr) return "—";
    return moment(dateStr).utcOffset("+05:30").format("DD MMM, hh:mm A");
};

const formatISTTime = (dateStr) => {
    if (!dateStr) return "—";
    return moment(dateStr).utcOffset("+05:30").format("hh:mm:ss A");
};

const formatDurationShort = (mins) => {
    if (!mins || mins <= 0) return "0m";
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

const Attendance = () => {
    const userInfo = JSON.parse(localStorage.getItem("userInfo"));
    const isAdmin = userInfo?.role === "admin" || userInfo?.role === "manager";

    const [activeTab, setActiveTab] = useState(isAdmin ? "attendance" : "my_attendance");
    const [attendanceData, setAttendanceData] = useState([]);
    const [sessionsData, setSessionsData] = useState([]);
    const [correctionsData, setCorrectionsData] = useState([]);
    const [employees, setEmployees] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [loading, setLoading] = useState(true);

    // Filters for Admin
    const [filterEmployee, setFilterEmployee] = useState("");
    const [filterDepartment, setFilterDepartment] = useState("All");
    const [filterDate, setFilterDate] = useState("");
    const [filterStatus, setFilterStatus] = useState("All");

    // Employee specific state
    const [todayRecord, setTodayRecord] = useState(null);
    const [actionLoading, setActionLoading] = useState(false);
    const [showCorrectionModal, setShowCorrectionModal] = useState(false);
    const [correctionForm, setCorrectionForm] = useState({
        date: moment().format("YYYY-MM-DD"),
        reason: "",
        proposedCheckIn: "",
        proposedCheckOut: "",
    });

    // Review Modal for Admin
    const [selectedCorrection, setSelectedCorrection] = useState(null);
    const [reviewStatus, setReviewStatus] = useState("Approved");
    const [adminComment, setAdminComment] = useState("");
    const [reviewLoading, setReviewLoading] = useState(false);

    // Clear Options Modal for Admin
    const [clearModalRecord, setClearModalRecord] = useState(null);
    const [clearActionLoading, setClearActionLoading] = useState(false);

    // Edit Attendance Modal for Admin
    const [editModalRecord, setEditModalRecord] = useState(null);
    const [editForm, setEditForm] = useState({
        checkIn: "",
        checkOut: "",
        status: "Present",
        shift: "General Shift (09:30 - 18:30)",
    });
    const [editLoading, setEditLoading] = useState(false);

    // Monthly Attendance & Inactivity Report State (Admin)
    const [reportMonth, setReportMonth] = useState(moment().utcOffset("+05:30").format("YYYY-MM"));
    const [monthlyReport, setMonthlyReport] = useState(null);
    const [monthlyLoading, setMonthlyLoading] = useState(false);
    const [dayDetailModal, setDayDetailModal] = useState(null); // { employee, day }
    const [monthInactivityModal, setMonthInactivityModal] = useState(null); // { employee, summary, activeDays }

    const fetchData = useCallback(async () => {
        setLoading(true);
        try {
            if (isAdmin) {
                const [attRes, sessRes, corrRes, empRes, deptRes] = await Promise.all([
                    API.get("/attendance", {
                        params: {
                            employee: filterEmployee || undefined,
                            department: filterDepartment !== "All" ? filterDepartment : undefined,
                            date: filterDate || undefined,
                            status: filterStatus !== "All" ? filterStatus : undefined,
                        },
                    }),
                    API.get("/attendance/sessions"),
                    API.get("/attendance/corrections"),
                    API.get("/employees"),
                    API.get("/departments"),
                ]);
                setAttendanceData(attRes.data || []);
                setSessionsData(sessRes.data || []);
                setCorrectionsData(corrRes.data || []);
                setEmployees(empRes.data || []);
                setDepartments(deptRes.data || []);
            } else {
                const { data } = await API.get("/attendance/my");
                setAttendanceData(data || []);
                const today = moment().format("YYYY-MM-DD");
                const todayRec = (data || []).find((r) => r.date === today);
                setTodayRecord(todayRec || null);
            }
        } catch (err) {
            console.error("Error fetching attendance data:", err);
            toast.error("Failed to load attendance records");
        } finally {
            setLoading(false);
        }
    }, [isAdmin, filterEmployee, filterDepartment, filterDate, filterStatus]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const fetchMonthlyReport = useCallback(async () => {
        if (!isAdmin) return;
        setMonthlyLoading(true);
        try {
            const { data } = await API.get("/attendance/monthly-report", {
                params: {
                    month: reportMonth,
                    employee: filterEmployee || undefined,
                    department: filterDepartment !== "All" ? filterDepartment : undefined,
                },
            });
            setMonthlyReport(data);
        } catch (err) {
            console.error("Error fetching monthly report:", err);
            toast.error("Failed to load monthly attendance report");
        } finally {
            setMonthlyLoading(false);
        }
    }, [isAdmin, reportMonth, filterEmployee, filterDepartment]);

    useEffect(() => {
        if (isAdmin && activeTab === "monthly") {
            fetchMonthlyReport();
        }
    }, [isAdmin, activeTab, fetchMonthlyReport]);

    // Employee Punch In / Out
    const handlePunch = async (type) => {
        setActionLoading(true);
        try {
            if (type === "checkin") {
                await API.post("/attendance/checkin", {
                    sessionId: userInfo?.sessionId,
                    location: { address: "Office / Geofence", lat: 28.6193, lng: 77.0293 },
                });
                toast.success("Clocked in successfully!");
            } else {
                await API.post("/attendance/checkout", {
                    location: { address: "Office / Geofence", lat: 28.6193, lng: 77.0293 },
                });
                toast.success("Clocked out successfully!");
            }
            fetchData();
        } catch (err) {
            toast.error(err.response?.data?.message || "Attendance punch failed");
        } finally {
            setActionLoading(false);
        }
    };

    // Employee submit correction request
    const handleSubmitCorrection = async (e) => {
        e.preventDefault();
        setActionLoading(true);
        try {
            await API.post("/attendance/correction", correctionForm);
            toast.success("Correction request submitted for Admin review!");
            setShowCorrectionModal(false);
            setCorrectionForm({
                date: moment().format("YYYY-MM-DD"),
                reason: "",
                proposedCheckIn: "",
                proposedCheckOut: "",
            });
            fetchData();
        } catch (err) {
            toast.error(err.response?.data?.message || "Failed to submit correction request");
        } finally {
            setActionLoading(false);
        }
    };

    // Admin Review Correction
    const handleReviewCorrection = async (e) => {
        e.preventDefault();
        setReviewLoading(true);
        try {
            await API.put(`/attendance/corrections/${selectedCorrection._id}`, {
                status: reviewStatus,
                adminComment,
            });
            toast.success(`Correction request ${reviewStatus.toLowerCase()} successfully!`);
            setSelectedCorrection(null);
            setAdminComment("");
            fetchData();
        } catch (err) {
            toast.error(err.response?.data?.message || "Failed to review correction");
        } finally {
            setReviewLoading(false);
        }
    };

    // CSV Export
    const handleExportCSV = () => {
        const baseUrl = API.defaults.baseURL || "http://localhost:5000/api";
        window.open(`${baseUrl}/attendance/export/csv`, "_blank");
    };

    const handleExportMonthlyCSV = () => {
        if (!monthlyReport || !monthlyReport.report?.length) {
            toast.error("No monthly data to export");
            return;
        }
        try {

        // Helper to auto-fit column widths so Excel never shows "########"
        const computeColWidths = (aoa, minWidths = []) => {
            const colCount = Math.max(...aoa.map((r) => r.length), 0);
            const widths = [];
            for (let c = 0; c < colCount; c++) {
                let maxLen = minWidths[c] || 10;
                for (let r = 0; r < aoa.length; r++) {
                    const val = aoa[r]?.[c];
                    if (val !== null && val !== undefined) {
                        const len = String(val).length;
                        if (len > maxLen) maxLen = len;
                    }
                }
                widths.push({ wch: Math.min(maxLen + 3, 42) });
            }
            return widths;
        };

        // Helper to build safe unique Excel worksheet tab names (max 31 chars, no \ / ? * [ ] :)
        const usedSheetNames = new Set(["employees summary", "daily check-in & out", "monthly matrix"]);
        const getSafeSheetName = (empName, empId) => {
            let base = (empName || empId || "Employee")
                .replace(/[\\/?*[\]:]/g, " ")
                .replace(/\s+/g, " ")
                .trim();
            if (!base) base = "Employee";
            let candidate = base.slice(0, 31).trim();
            let counter = 2;
            while (usedSheetNames.has(candidate.toLowerCase())) {
                const suffix = ` (${counter})`;
                candidate = base.slice(0, 31 - suffix.length).trim() + suffix;
                counter += 1;
            }
            usedSheetNames.add(candidate.toLowerCase());
            return candidate;
        };

        const wb = XLSX.utils.book_new();

        // ------------------------------------------------------------------
        // Sheet 1: Employees Summary (All employees' Totals side-by-side)
        // ------------------------------------------------------------------
        const summaryHeaders = [
            "Employee ID",
            "Name",
            "Department",
            "Designation",
            "Total Present",
            "Total Late",
            "Total Half-Day",
            "Total Absent",
            "Total Leave",
            "Weekend Off",
            "Total Work Time",
            "Total Work (Mins)",
            "Total Break (Mins)",
            "Total Inactivity",
            "Total Inactivity (Mins)",
            "Inactivity Alerts",
        ];

        const grandTotals = {
            present: 0,
            late: 0,
            halfDay: 0,
            absent: 0,
            leave: 0,
            weekend: 0,
            workMins: 0,
            breakMins: 0,
            inactiveMins: 0,
            alerts: 0,
        };

        const summaryRows = monthlyReport.report.map((row) => {
            const s = row.summary;
            grandTotals.present += s.present;
            grandTotals.late += s.late;
            grandTotals.halfDay += s.halfDay;
            grandTotals.absent += s.absent;
            grandTotals.leave += s.leave;
            grandTotals.weekend += s.weekend;
            grandTotals.workMins += s.totalWorkMinutes;
            grandTotals.breakMins += s.totalBreakMinutes;
            grandTotals.inactiveMins += s.totalInactiveMinutes;
            grandTotals.alerts += s.totalInactiveAlerts;

            return [
                row.employee.employeeId || "Staff",
                row.employee.name || "",
                row.employee.department || "General",
                row.employee.designation || "Employee",
                s.present,
                s.late,
                s.halfDay,
                s.absent,
                s.leave,
                s.weekend,
                formatDurationShort(s.totalWorkMinutes),
                s.totalWorkMinutes,
                s.totalBreakMinutes,
                formatDurationShort(s.totalInactiveMinutes),
                s.totalInactiveMinutes,
                s.totalInactiveAlerts,
            ];
        });

        const summaryAoa = [
            [`Employees Monthly Attendance & Inactivity Summary - ${monthlyReport.monthLabel}`],
            [],
            summaryHeaders,
            ...summaryRows,
            [
                "TOTAL",
                `${monthlyReport.report.length} Employees`,
                "",
                "",
                grandTotals.present,
                grandTotals.late,
                grandTotals.halfDay,
                grandTotals.absent,
                grandTotals.leave,
                grandTotals.weekend,
                formatDurationShort(grandTotals.workMins),
                grandTotals.workMins,
                grandTotals.breakMins,
                formatDurationShort(grandTotals.inactiveMins),
                grandTotals.inactiveMins,
                grandTotals.alerts,
            ],
        ];
        const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
        wsSummary["!cols"] = computeColWidths(summaryAoa.slice(2), [14, 22, 20, 18, 13, 11, 14, 13, 12, 13, 16, 17, 17, 16, 22, 16]);
        XLSX.utils.book_append_sheet(wb, wsSummary, "Employees Summary");

        // ------------------------------------------------------------------
        // Sheet 2: Daily Check-In & Check-Out Logs (Combined filterable log)
        // ------------------------------------------------------------------
        const detailHeaders = [
            "Date",
            "Day",
            "Employee ID",
            "Name",
            "Department",
            "Status",
            "Check-In (IST)",
            "Check-Out (IST)",
            "Work Duration (Mins)",
            "Break (Mins)",
            "Inactive (Mins)",
        ];
        const detailRows = [];
        monthlyReport.report.forEach((row) => {
            row.days.forEach((d) => {
                if (d.status === "Upcoming") return;
                const formattedDate = moment(d.date, "YYYY-MM-DD").format("DD MMM YYYY");
                const inTime = d.checkIn ? moment(d.checkIn).utcOffset("+05:30").format("hh:mm:ss A") : "—";
                const outTime = d.checkOut ? moment(d.checkOut).utcOffset("+05:30").format("hh:mm:ss A") : "—";
                detailRows.push([
                    formattedDate,
                    d.weekday,
                    row.employee.employeeId || "Staff",
                    row.employee.name || "",
                    row.employee.department || "General",
                    d.status,
                    inTime,
                    outTime,
                    d.workDuration || 0,
                    d.totalBreakMinutes || 0,
                    d.totalInactiveMinutes || 0,
                ]);
            });
        });

        const detailAoa = [
            [`Daily Check-In / Check-Out Logs - ${monthlyReport.monthLabel}`],
            [],
            detailHeaders,
            ...detailRows,
        ];
        const wsDaily = XLSX.utils.aoa_to_sheet(detailAoa);
        wsDaily["!cols"] = computeColWidths(detailAoa.slice(2), [15, 8, 14, 24, 24, 12, 16, 16, 20, 14, 16]);
        XLSX.utils.book_append_sheet(wb, wsDaily, "Daily Check-In & Out");

        // ------------------------------------------------------------------
        // Sheet 3: Monthly Matrix (Calendar grid)
        // ------------------------------------------------------------------
        const dayHeaders = monthlyReport.daysHeader.map((d) => `${String(d.day).padStart(2, "0")} ${d.weekday}`);
        const matrixHeaders = [
            "Employee ID",
            "Name",
            "Department",
            "Present",
            "Late",
            "Half-Day",
            "Absent",
            "Leave",
            "Total Work (Mins)",
            "Total Inactive (Mins)",
            ...dayHeaders,
        ];
        const matrixRows = monthlyReport.report.map((row) => {
            const dayCells = row.days.map((d) => {
                const code =
                    d.status === "Present"
                        ? "P"
                        : d.status === "Late"
                        ? "L"
                        : d.status === "Half-Day"
                        ? "HD"
                        : d.status === "Absent"
                        ? "A"
                        : d.status === "Leave"
                        ? "LV"
                        : d.status === "Weekend"
                        ? "WO"
                        : "-";

                const parts = [code];
                if (d.checkIn || d.checkOut) {
                    const inTime = d.checkIn ? moment(d.checkIn).utcOffset("+05:30").format("hh:mm A") : "--";
                    const outTime = d.checkOut ? moment(d.checkOut).utcOffset("+05:30").format("hh:mm A") : "--";
                    parts.push(`In: ${inTime}`);
                    parts.push(`Out: ${outTime}`);
                }
                if (d.totalInactiveMinutes > 0) {
                    parts.push(`Inactive: ${d.totalInactiveMinutes}m`);
                }
                return parts.join(" | ");
            });
            return [
                row.employee.employeeId || "Staff",
                row.employee.name || "",
                row.employee.department || "General",
                row.summary.present,
                row.summary.late,
                row.summary.halfDay,
                row.summary.absent,
                row.summary.leave,
                row.summary.totalWorkMinutes,
                row.summary.totalInactiveMinutes,
                ...dayCells,
            ];
        });

        const matrixAoa = [
            [`Monthly Attendance Matrix - ${monthlyReport.monthLabel}`],
            [],
            matrixHeaders,
            ...matrixRows,
        ];
        const wsMatrix = XLSX.utils.aoa_to_sheet(matrixAoa);
        wsMatrix["!cols"] = computeColWidths(matrixAoa.slice(2), [14, 22, 20, 10, 8, 10, 9, 8, 18, 20]);
        XLSX.utils.book_append_sheet(wb, wsMatrix, "Monthly Matrix");

        // ------------------------------------------------------------------
        // Separate Sheet per Employee (Profile + Totals + Full Month Day-by-Day)
        // ------------------------------------------------------------------
        monthlyReport.report.forEach((row) => {
            const emp = row.employee;
            const s = row.summary;
            const sheetName = getSafeSheetName(emp.name, emp.employeeId);

            const empDailyHeaders = [
                "Date",
                "Day",
                "Status",
                "Check-In (IST)",
                "Check-Out (IST)",
                "Work Duration",
                "Work (Mins)",
                "Break (Mins)",
                "Inactive (Mins)",
            ];

            const empDailyRows = row.days.map((d) => {
                const formattedDate = moment(d.date, "YYYY-MM-DD").format("DD MMM YYYY");
                const inTime = d.checkIn ? moment(d.checkIn).utcOffset("+05:30").format("hh:mm:ss A") : "—";
                const outTime = d.checkOut ? moment(d.checkOut).utcOffset("+05:30").format("hh:mm:ss A") : "—";
                const workDisplay = d.workDuration > 0 ? formatDurationShort(d.workDuration) : "—";

                return [
                    formattedDate,
                    d.weekday,
                    d.status,
                    inTime,
                    outTime,
                    workDisplay,
                    d.workDuration || 0,
                    d.totalBreakMinutes || 0,
                    d.totalInactiveMinutes || 0,
                ];
            });

            const empAoa = [
                [`EMPLOYEE ATTENDANCE & INACTIVITY REPORT - ${monthlyReport.monthLabel.toUpperCase()}`],
                [],
                ["Employee Name", emp.name || "", "Employee ID", emp.employeeId || "Staff"],
                ["Department", emp.department || "General", "Designation", emp.designation || "Employee"],
                [],
                ["MONTHLY SUMMARY TOTALS"],
                [
                    "Total Present",
                    "Total Late",
                    "Total Half-Day",
                    "Total Absent",
                    "Total Leave",
                    "Weekend Off",
                    "Total Work Time",
                    "Total Break (Mins)",
                    "Total Inactivity",
                ],
                [
                    s.present,
                    s.late,
                    s.halfDay,
                    s.absent,
                    s.leave,
                    s.weekend,
                    `${formatDurationShort(s.totalWorkMinutes)} (${s.totalWorkMinutes}m)`,
                    s.totalBreakMinutes,
                    `${formatDurationShort(s.totalInactiveMinutes)} (${s.totalInactiveMinutes}m / ${s.totalInactiveAlerts} alerts)`,
                ],
                [],
                ["DAY-BY-DAY ATTENDANCE DETAILS"],
                empDailyHeaders,
                ...empDailyRows,
                [
                    "TOTAL",
                    `${monthlyReport.daysInMonth} Days`,
                    `P:${s.present} | L:${s.late} | HD:${s.halfDay} | A:${s.absent} | LV:${s.leave}`,
                    "—",
                    "—",
                    formatDurationShort(s.totalWorkMinutes),
                    s.totalWorkMinutes,
                    s.totalBreakMinutes,
                    s.totalInactiveMinutes,
                ],
            ];

            const wsEmp = XLSX.utils.aoa_to_sheet(empAoa);
            wsEmp["!cols"] = computeColWidths(empAoa.slice(6), [16, 12, 24, 16, 16, 16, 18, 16, 22]);
            XLSX.utils.book_append_sheet(wb, wsEmp, sheetName);
        });

        XLSX.writeFile(wb, `monthly_attendance_${monthlyReport.month}.xlsx`);
        toast.success(`Downloaded monthly_attendance_${monthlyReport.month}.xlsx with ${monthlyReport.report.length} employee sheets!`);
        } catch (err) {
            console.error("Excel export error:", err);
            toast.error(`Failed to export Excel: ${err?.message || "Unknown error"}`);
        }
    };

    if (loading && attendanceData.length === 0) {
        return (
            <div className="h-[70vh] flex items-center justify-center">
                <Loader2 className="animate-spin text-primary w-10 h-10" />
            </div>
        );
    }

    return (
        <div className="space-y-6 sm:space-y-8 animate-in fade-in duration-300 pb-16 font-sans">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                        {isAdmin ? "Attendance & Login Sessions History" : "My Attendance"}
                    </h1>
                    <p className="text-xs sm:text-sm font-semibold text-slate-500 mt-1">
                        {isAdmin
                            ? "Complete log of employee daily attendance, browser sessions, and correction requests"
                            : "Daily check-in / check-out history and session duration"}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {isAdmin && (
                        <>
                            <button
                                onClick={async () => {
                                    if (window.confirm("Are you sure you want to sign out all employees for today and close their active sessions?")) {
                                        try {
                                            const res = await API.post("/attendance/signout-all");
                                            toast.success(res.data.message || "All employees signed out successfully!");
                                            fetchData();
                                        } catch (err) {
                                            toast.error(err.response?.data?.message || "Failed to signout employees");
                                        }
                                    }
                                }}
                                className="w-full sm:w-auto px-5 py-3 bg-rose-600 hover:bg-rose-700 text-white rounded-2xl text-xs font-black shadow-md transition-all flex items-center justify-center space-x-2"
                            >
                                <LogOut size={15} />
                                <span>Sign Out All Employees</span>
                            </button>
                            <button
                                onClick={handleExportCSV}
                                className="w-full sm:w-auto px-5 py-3 bg-white border border-slate-200 rounded-2xl text-xs font-black text-slate-700 hover:bg-slate-50 flex items-center justify-center space-x-2 shadow-sm transition-all"
                            >
                                <Download size={15} />
                                <span>Export CSV</span>
                            </button>
                        </>
                    )}
                    {!isAdmin && (
                        <button
                            onClick={() => setShowCorrectionModal(true)}
                            className="w-full sm:w-auto px-5 py-3 bg-primary text-white rounded-2xl text-xs font-black uppercase tracking-wider shadow-md hover:bg-blue-600 transition-all flex items-center justify-center space-x-2"
                        >
                            <FileText size={15} />
                            <span>Request Attendance Correction</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Admin Tabs */}
            {isAdmin && (
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
                    <button
                        onClick={() => setActiveTab("attendance")}
                        className={`px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                            activeTab === "attendance" ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
                        }`}
                    >
                        Attendance Records ({attendanceData.length})
                    </button>
                    <button
                        onClick={() => setActiveTab("monthly")}
                        className={`px-5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 ${
                            activeTab === "monthly" ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
                        }`}
                    >
                        <Calendar size={14} />
                        <span>Monthly Report</span>
                    </button>
                    <button
                        onClick={() => setActiveTab("sessions")}
                        className={`px-5 py-2.5 rounded-xl text-xs font-black transition-all ${
                            activeTab === "sessions" ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
                        }`}
                    >
                        Live Session Logs ({sessionsData.length})
                    </button>
                    <button
                        onClick={() => setActiveTab("corrections")}
                        className={`px-5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 ${
                            activeTab === "corrections" ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
                        }`}
                    >
                        <span>Correction Requests</span>
                        {correctionsData.filter((c) => c.correctionRequest?.status === "Pending").length > 0 && (
                            <span className="w-5 h-5 bg-rose-500 text-white rounded-full text-[10px] flex items-center justify-center font-black">
                                {correctionsData.filter((c) => c.correctionRequest?.status === "Pending").length}
                            </span>
                        )}
                    </button>
                </div>
            )}

            {/* ======================================================== */}
            {/* ADMIN TAB 1: ALL ATTENDANCE RECORDS */}
            {/* ======================================================== */}
            {isAdmin && activeTab === "attendance" && (
                <div className="space-y-6">
                    {/* Filter Bar */}
                    <div className="p-5 bg-white rounded-3xl border border-slate-200/80 shadow-sm grid grid-cols-1 sm:grid-cols-4 gap-4">
                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                Employee
                            </label>
                            <select
                                value={filterEmployee}
                                onChange={(e) => setFilterEmployee(e.target.value)}
                                className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                            >
                                <option value="">All Employees</option>
                                {employees.map((emp) => (
                                    <option key={emp._id} value={emp._id}>
                                        {emp.name} ({emp.employeeId || "Staff"})
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                Department
                            </label>
                            <select
                                value={filterDepartment}
                                onChange={(e) => setFilterDepartment(e.target.value)}
                                className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                            >
                                <option value="All">All Departments</option>
                                {departments.map((dept) => (
                                    <option key={dept._id} value={dept._id}>
                                        {dept.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                Specific Date
                            </label>
                            <input
                                type="date"
                                value={filterDate}
                                onChange={(e) => setFilterDate(e.target.value)}
                                className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                            />
                        </div>
                        <div>
                            <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                Status
                            </label>
                            <select
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                                className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                            >
                                <option value="All">All Statuses</option>
                                <option value="Present">Present</option>
                                <option value="Late">Late</option>
                                <option value="Half-Day">Half-Day</option>
                                <option value="Absent">Absent</option>
                            </select>
                        </div>
                    </div>

                    {/* Table */}
                    <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-400 font-black uppercase tracking-wider text-[10px]">
                                        <th className="py-4 px-6">Employee ID & Name</th>
                                        <th className="py-4 px-6">Department</th>
                                        <th className="py-4 px-6">Date</th>
                                        <th className="py-4 px-6">Check-In (IST)</th>
                                        <th className="py-4 px-6">Check-Out (IST)</th>
                                        <th className="py-4 px-6">Duration</th>
                                        <th className="py-4 px-6">Inactivity</th>
                                        <th className="py-4 px-6">Shift</th>
                                        <th className="py-4 px-6 text-center">Status</th>
                                        <th className="py-4 px-6 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                                    {attendanceData.length > 0 ? (
                                        attendanceData.map((r) => (
                                            <tr key={r._id} className="hover:bg-slate-50/70 transition-colors">
                                                <td className="py-4 px-6">
                                                    <span className="font-mono text-[10px] text-slate-400 block">
                                                        {r.user?.employeeId || "EMP-N/A"}
                                                    </span>
                                                    <span className="font-black text-slate-900 text-sm block">
                                                        {r.user?.name || "Staff"}
                                                    </span>
                                                </td>
                                                <td className="py-4 px-6 text-slate-600 font-semibold">
                                                    {r.user?.department?.name || "General"}
                                                </td>
                                                <td className="py-4 px-6 font-bold text-slate-800">{r.date}</td>
                                                <td className="py-4 px-6 font-semibold">{formatIST(r.checkIn)}</td>
                                                <td className="py-4 px-6 font-semibold">{formatIST(r.checkOut)}</td>
                                                <td className="py-4 px-6">
                                                    {r.workDuration ? `${r.workDuration} mins` : "—"}
                                                </td>
                                                <td className="py-4 px-6">
                                                    {r.totalInactiveMinutes > 0 ? (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setDayDetailModal({
                                                                    employee: {
                                                                        name: r.user?.name || "Staff",
                                                                        employeeId: r.user?.employeeId || "EMP-N/A",
                                                                        department: r.user?.department?.name || "General",
                                                                    },
                                                                    day: {
                                                                        date: r.date,
                                                                        status: r.status,
                                                                        checkIn: r.checkIn,
                                                                        checkOut: r.checkOut,
                                                                        workDuration: r.workDuration || 0,
                                                                        totalBreakMinutes: r.totalBreakMinutes || 0,
                                                                        breaks: r.breaks || [],
                                                                        shift: r.shift || "General Shift",
                                                                        totalInactiveMinutes: r.totalInactiveMinutes,
                                                                        inactiveCount: r.inactiveCount || 0,
                                                                        inactivityIntervals: r.inactivityIntervals || [],
                                                                    },
                                                                })
                                                            }
                                                            className="px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-black inline-flex items-center gap-1 transition-all"
                                                            title="Click to view inactive time windows"
                                                        >
                                                            <AlertTriangle size={12} />
                                                            <span>{formatDurationShort(r.totalInactiveMinutes)} ({r.inactiveCount}x)</span>
                                                        </button>
                                                    ) : (
                                                        <span className="text-[11px] font-bold text-emerald-600">0m</span>
                                                    )}
                                                </td>
                                                <td className="py-4 px-6 text-slate-500 text-[11px] truncate max-w-xs">
                                                    {r.shift || "General Shift"}
                                                </td>
                                                <td className="py-4 px-6 text-center">
                                                    <span
                                                        className={`px-3 py-1 rounded-full text-[11px] font-black ${
                                                            r.status === "Present"
                                                                ? "bg-emerald-100 text-emerald-800"
                                                                : r.status === "Late"
                                                                ? "bg-amber-100 text-amber-800"
                                                                : r.status === "Half-Day"
                                                                ? "bg-purple-100 text-purple-800"
                                                                : "bg-rose-100 text-rose-800"
                                                        }`}
                                                    >
                                                        {r.status}
                                                    </span>
                                                </td>
                                                <td className="py-4 px-6 text-right">
                                                    <div className="flex items-center justify-end space-x-2">
                                                        <button
                                                            onClick={() => {
                                                                setEditModalRecord(r);
                                                                setEditForm({
                                                                    checkIn: r.checkIn ? moment(r.checkIn).format("YYYY-MM-DDTHH:mm") : "",
                                                                    checkOut: r.checkOut ? moment(r.checkOut).format("YYYY-MM-DDTHH:mm") : "",
                                                                    status: r.status || "Present",
                                                                    shift: r.shift || "General Shift (09:30 - 18:30)",
                                                                });
                                                            }}
                                                            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-[11px] font-bold transition-all shadow-xs"
                                                            title="Edit Punch In, Punch Out & Status"
                                                        >
                                                            Edit
                                                        </button>
                                                        <button
                                                            onClick={() => setClearModalRecord(r)}
                                                            className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-[11px] font-bold transition-all shadow-xs"
                                                            title="Choose What to Clear"
                                                        >
                                                            Clear...
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    ) : (
                                        <tr>
                                            <td colSpan="10" className="py-12 text-center text-slate-400 font-semibold">
                                                No attendance records match your filters.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {/* ======================================================== */}
            {/* ADMIN TAB: MONTHLY REPORT & INACTIVITY MATRIX */}
            {/* ======================================================== */}
            {isAdmin && activeTab === "monthly" && (
                <div className="space-y-6">
                    {/* Controls Bar */}
                    <div className="p-5 bg-white rounded-3xl border border-slate-200/80 shadow-sm flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 flex-1">
                            <div>
                                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                    Select Month
                                </label>
                                <div className="flex items-center space-x-1.5">
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setReportMonth((prev) =>
                                                moment(prev + "-01", "YYYY-MM-DD").subtract(1, "month").format("YYYY-MM")
                                            )
                                        }
                                        className="p-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-600 transition-all"
                                        title="Previous Month"
                                    >
                                        <ChevronLeft size={16} />
                                    </button>
                                    <input
                                        type="month"
                                        value={reportMonth}
                                        onChange={(e) => e.target.value && setReportMonth(e.target.value)}
                                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                                    />
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setReportMonth((prev) =>
                                                moment(prev + "-01", "YYYY-MM-DD").add(1, "month").format("YYYY-MM")
                                            )
                                        }
                                        className="p-2.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-600 transition-all"
                                        title="Next Month"
                                    >
                                        <ChevronRight size={16} />
                                    </button>
                                </div>
                            </div>

                            <div>
                                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                    Employee
                                </label>
                                <select
                                    value={filterEmployee}
                                    onChange={(e) => setFilterEmployee(e.target.value)}
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                                >
                                    <option value="">All Employees</option>
                                    {employees.map((emp) => (
                                        <option key={emp._id} value={emp._id}>
                                            {emp.name} ({emp.employeeId || "Staff"})
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                    Department
                                </label>
                                <select
                                    value={filterDepartment}
                                    onChange={(e) => setFilterDepartment(e.target.value)}
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                                >
                                    <option value="All">All Departments</option>
                                    {departments.map((dept) => (
                                        <option key={dept._id} value={dept._id}>
                                            {dept.name}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={handleExportMonthlyCSV}
                            className="px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-black flex items-center justify-center space-x-2 shadow-sm transition-all shrink-0"
                        >
                            <Download size={14} />
                            <span>Export Excel (.xlsx)</span>
                        </button>
                    </div>

                    {/* Legend Bar */}
                    <div className="px-5 py-3.5 bg-white rounded-2xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3 text-[11px] font-bold">
                        <div className="flex flex-wrap items-center gap-3">
                            <span className="text-slate-400 uppercase tracking-wider text-[10px] font-black">Legend:</span>
                            <span className="inline-flex items-center gap-1.5 text-emerald-800">
                                <span className="w-6 h-5 rounded-md bg-emerald-100 border border-emerald-200 flex items-center justify-center font-black text-[10px]">P</span>
                                Present
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-amber-800">
                                <span className="w-6 h-5 rounded-md bg-amber-100 border border-amber-200 flex items-center justify-center font-black text-[10px]">L</span>
                                Late
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-purple-800">
                                <span className="w-6 h-5 rounded-md bg-purple-100 border border-purple-200 flex items-center justify-center font-black text-[10px]">HD</span>
                                Half-Day
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-rose-800">
                                <span className="w-6 h-5 rounded-md bg-rose-100 border border-rose-200 flex items-center justify-center font-black text-[10px]">A</span>
                                Absent
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-sky-800">
                                <span className="w-6 h-5 rounded-md bg-sky-100 border border-sky-200 flex items-center justify-center font-black text-[10px]">LV</span>
                                Leave
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-slate-600">
                                <span className="w-6 h-5 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center font-black text-[10px]">WO</span>
                                Sunday Off
                            </span>
                        </div>
                        <span className="text-[11px] font-semibold text-slate-500">
                            Click any day cell (or Inactive total) to view exact <strong className="text-slate-800">Inactivity From → To</strong> timestamps.
                        </span>
                    </div>

                    {/* Matrix Table */}
                    <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
                        {monthlyLoading ? (
                            <div className="py-16 flex items-center justify-center">
                                <Loader2 className="animate-spin text-primary w-8 h-8" />
                            </div>
                        ) : monthlyReport && monthlyReport.report?.length > 0 ? (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs border-collapse">
                                    <thead>
                                        <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-500 font-black uppercase tracking-wider text-[10px]">
                                            <th className="py-3.5 px-4 sticky left-0 z-20 bg-slate-50 border-r border-slate-200 min-w-[190px]">
                                                Employee
                                            </th>
                                            <th className="py-3.5 px-3 text-center bg-slate-50 border-r border-slate-200 min-w-[175px]">
                                                Month Summary
                                            </th>
                                            {monthlyReport.daysHeader.map((dh) => (
                                                <th
                                                    key={dh.date}
                                                    className={`py-2.5 px-1.5 text-center min-w-[46px] border-r border-slate-100 ${
                                                        dh.isToday
                                                            ? "bg-blue-50 text-primary"
                                                            : dh.isWeekend
                                                            ? "bg-slate-100/70 text-slate-400"
                                                            : ""
                                                    }`}
                                                >
                                                    <div className="text-[11px] font-black">{String(dh.day).padStart(2, "0")}</div>
                                                    <div className="text-[9px] font-bold opacity-80">{dh.weekday}</div>
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {monthlyReport.report.map((row) => {
                                            const activeInactiveDays = row.days.filter((d) => d.totalInactiveMinutes > 0);
                                            return (
                                                <tr key={row.employee._id} className="hover:bg-slate-50/50 transition-colors">
                                                    {/* Sticky Employee Column */}
                                                    <td className="py-3 px-4 sticky left-0 z-10 bg-white border-r border-slate-200">
                                                        <span className="font-mono text-[10px] text-slate-400 block">
                                                            {row.employee.employeeId}
                                                        </span>
                                                        <span className="font-black text-slate-900 text-xs block truncate max-w-[165px]">
                                                            {row.employee.name}
                                                        </span>
                                                        <span className="text-[10px] text-slate-500 font-semibold block truncate max-w-[165px]">
                                                            {row.employee.department}
                                                        </span>
                                                    </td>

                                                    {/* Monthly Totals Column */}
                                                    <td className="py-2.5 px-3 border-r border-slate-200 bg-slate-50/30">
                                                        <div className="flex flex-wrap items-center justify-center gap-1 text-[10px] font-black">
                                                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800" title="Present">
                                                                P:{row.summary.present}
                                                            </span>
                                                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800" title="Late">
                                                                L:{row.summary.late}
                                                            </span>
                                                            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800" title="Absent">
                                                                A:{row.summary.absent}
                                                            </span>
                                                            {row.summary.halfDay > 0 && (
                                                                <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800" title="Half-Day">
                                                                    HD:{row.summary.halfDay}
                                                                </span>
                                                            )}
                                                            {row.summary.leave > 0 && (
                                                                <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800" title="Approved Leave">
                                                                    LV:{row.summary.leave}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="mt-1.5 flex items-center justify-center">
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setMonthInactivityModal({
                                                                        employee: row.employee,
                                                                        summary: row.summary,
                                                                        activeDays: activeInactiveDays,
                                                                    })
                                                                }
                                                                className={`px-2 py-0.5 rounded-full text-[10px] font-black border transition-all ${
                                                                    row.summary.totalInactiveMinutes > 0
                                                                        ? "bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200 cursor-pointer"
                                                                        : "bg-emerald-50 text-emerald-700 border-emerald-200 cursor-pointer"
                                                                }`}
                                                                title="Click to see all inactive dates & times for this month"
                                                            >
                                                                Inactive: {formatDurationShort(row.summary.totalInactiveMinutes)}
                                                            </button>
                                                        </div>
                                                    </td>

                                                    {/* Daily Cells */}
                                                    {row.days.map((d) => {
                                                        const code =
                                                            d.status === "Present"
                                                                ? "P"
                                                                : d.status === "Late"
                                                                ? "L"
                                                                : d.status === "Half-Day"
                                                                ? "HD"
                                                                : d.status === "Absent"
                                                                ? "A"
                                                                : d.status === "Leave"
                                                                ? "LV"
                                                                : d.status === "Weekend"
                                                                ? "WO"
                                                                : "—";

                                                        const cellStyle =
                                                            d.status === "Present"
                                                                ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200"
                                                                : d.status === "Late"
                                                                ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200"
                                                                : d.status === "Half-Day"
                                                                ? "bg-purple-50 hover:bg-purple-100 text-purple-800 border-purple-200"
                                                                : d.status === "Absent"
                                                                ? "bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200"
                                                                : d.status === "Leave"
                                                                ? "bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200"
                                                                : d.status === "Weekend"
                                                                ? "bg-slate-100/80 hover:bg-slate-200/70 text-slate-400 border-slate-200"
                                                                : "bg-white text-slate-300 border-slate-100 cursor-default";

                                                        const isClickable = d.status !== "Upcoming";

                                                        return (
                                                            <td key={d.date} className="p-1 text-center border-r border-slate-100 align-middle">
                                                                <button
                                                                    type="button"
                                                                    disabled={!isClickable}
                                                                    onClick={() =>
                                                                        isClickable &&
                                                                        setDayDetailModal({
                                                                            employee: row.employee,
                                                                            day: d,
                                                                        })
                                                                    }
                                                                    title={
                                                                        isClickable
                                                                            ? `${row.employee.name} | ${d.date} (${d.status})${
                                                                                  d.totalInactiveMinutes > 0
                                                                                      ? ` | Inactive: ${d.totalInactiveMinutes} mins — Click for details`
                                                                                      : " — Click for day details"
                                                                              }`
                                                                            : "Upcoming date"
                                                                    }
                                                                    className={`w-full min-h-[42px] px-1 py-1 rounded-lg border text-[10px] font-black flex flex-col items-center justify-center transition-all ${cellStyle} ${
                                                                        d.totalInactiveMinutes > 0 ? "ring-1 ring-rose-400/70" : ""
                                                                    }`}
                                                                >
                                                                    <span>{code}</span>
                                                                    {d.totalInactiveMinutes > 0 && (
                                                                        <span className="mt-0.5 px-1 rounded bg-rose-600 text-white text-[8px] font-black leading-tight">
                                                                            {formatDurationShort(d.totalInactiveMinutes)}
                                                                        </span>
                                                                    )}
                                                                </button>
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <div className="py-12 text-center text-slate-400 font-semibold">
                                No employee records found for this month/filter.
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ======================================================== */}
            {/* ADMIN TAB 2: LIVE SESSION LOGS */}
            {/* ======================================================== */}
            {isAdmin && activeTab === "sessions" && (
                <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
                    <div className="p-6 border-b border-slate-100">
                        <h3 className="text-base font-black text-slate-900">
                            Authenticated Sessions & Heartbeat Logs
                        </h3>
                        <p className="text-xs text-slate-500 font-semibold mt-0.5">
                            Server-maintained records. When heartbeats pause, session status transitions to heartbeat_missing, and triggers an inactivity alert after &gt;10 mins.
                        </p>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-400 font-black uppercase tracking-wider text-[10px]">
                                    <th className="py-4 px-6">Employee</th>
                                    <th className="py-4 px-6">Session ID</th>
                                    <th className="py-4 px-6">Device & Browser</th>
                                    <th className="py-4 px-6">Login Time (IST)</th>
                                    <th className="py-4 px-6">Last Confirmed Heartbeat</th>
                                    <th className="py-4 px-6">Duration</th>
                                    <th className="py-4 px-6 text-right">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                                {sessionsData.map((s) => (
                                    <tr key={s._id} className="hover:bg-slate-50/70">
                                        <td className="py-4 px-6">
                                            <span className="font-black text-slate-900 block">{s.user?.name}</span>
                                            <span className="text-[11px] text-slate-400">{s.user?.department?.name || "Staff"}</span>
                                        </td>
                                        <td className="py-4 px-6 font-mono text-slate-600">
                                            {s.sessionId?.slice(0, 16)}...
                                        </td>
                                        <td className="py-4 px-6">
                                            <span className="block font-semibold text-slate-800">{s.deviceInfo?.browser}</span>
                                            <span className="text-[10px] text-slate-400">{s.deviceInfo?.os} · {s.deviceInfo?.ipAddress}</span>
                                        </td>
                                        <td className="py-4 px-6 font-semibold">{formatIST(s.loginTime)}</td>
                                        <td className="py-4 px-6 font-semibold">{formatIST(s.lastHeartbeat)}</td>
                                        <td className="py-4 px-6">{s.durationMinutes || 0} mins</td>
                                        <td className="py-4 px-6 text-right">
                                            {s.sessionStatus === "active" && (
                                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800">
                                                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                                                    Active
                                                </span>
                                            )}
                                            {s.sessionStatus === "heartbeat_missing" && (
                                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-amber-100 text-amber-800">
                                                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                                                    Heartbeat Missing
                                                </span>
                                            )}
                                            {s.sessionStatus === "inactive" && (
                                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-rose-100 text-rose-800">
                                                    <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                                                    Inactive &gt; 10m
                                                </span>
                                            )}
                                            {s.sessionStatus === "logged_out" && (
                                                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-slate-100 text-slate-600">
                                                    Logged Out
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* ======================================================== */}
            {/* ADMIN TAB 3: CORRECTION REQUESTS */}
            {/* ======================================================== */}
            {isAdmin && activeTab === "corrections" && (
                <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                            <thead>
                                <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-400 font-black uppercase tracking-wider text-[10px]">
                                    <th className="py-4 px-6">Employee</th>
                                    <th className="py-4 px-6">Date to Correct</th>
                                    <th className="py-4 px-6">Reason Provided</th>
                                    <th className="py-4 px-6">Proposed Timings (IST)</th>
                                    <th className="py-4 px-6">Status</th>
                                    <th className="py-4 px-6 text-right">Review Action</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                                {correctionsData.length > 0 ? (
                                    correctionsData.map((c) => (
                                        <tr key={c._id} className="hover:bg-slate-50/70">
                                            <td className="py-4 px-6">
                                                <span className="font-black text-slate-900 block">{c.user?.name}</span>
                                                <span className="text-[11px] text-slate-400">{c.user?.department?.name || "Staff"}</span>
                                            </td>
                                            <td className="py-4 px-6 font-bold text-slate-900">{c.date}</td>
                                            <td className="py-4 px-6 max-w-xs text-slate-700 font-medium">
                                                {c.correctionRequest?.reason}
                                            </td>
                                            <td className="py-4 px-6">
                                                <div>In: <strong>{formatIST(c.correctionRequest?.proposedCheckIn)}</strong></div>
                                                <div>Out: <strong>{formatIST(c.correctionRequest?.proposedCheckOut)}</strong></div>
                                            </td>
                                            <td className="py-4 px-6">
                                                <span className={`px-3 py-1 rounded-full text-[11px] font-black ${
                                                    c.correctionRequest?.status === "Approved"
                                                        ? "bg-emerald-100 text-emerald-800"
                                                        : c.correctionRequest?.status === "Rejected"
                                                        ? "bg-rose-100 text-rose-800"
                                                        : "bg-amber-100 text-amber-800"
                                                }`}>
                                                    {c.correctionRequest?.status}
                                                </span>
                                            </td>
                                            <td className="py-4 px-6 text-right">
                                                <button
                                                    onClick={() => {
                                                        setSelectedCorrection(c);
                                                        setReviewStatus("Approved");
                                                        setAdminComment("");
                                                    }}
                                                    className="px-4 py-2 bg-slate-900 hover:bg-black text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                                                >
                                                    Review
                                                </button>
                                            </td>
                                        </tr>
                                    ))
                                ) : (
                                    <tr>
                                        <td colSpan="6" className="py-12 text-center text-slate-400 font-semibold">
                                            No attendance correction requests submitted.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* ======================================================== */}
            {/* EMPLOYEE VIEW: ATTENDANCE HISTORY & PUNCH */}
            {/* ======================================================== */}
            {!isAdmin && (
                <div className="space-y-6">
                    {/* Today's Punch Card */}
                    <div className="p-5 sm:p-8 rounded-2xl sm:rounded-3xl bg-white border border-slate-200/80 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6">
                        <div>
                            <span className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-primary bg-primary/10 px-3 py-1 rounded-full">
                                Today: {moment().format("DD MMMM YYYY")}
                            </span>
                            <h2 className="text-xl sm:text-2xl font-black text-slate-900 mt-2">
                                {todayRecord?.checkIn ? "You are Checked In" : "You have not Checked In yet"}
                            </h2>
                            <p className="text-xs font-semibold text-slate-500 mt-1">
                                Shift: General Shift (09:30 AM – 06:30 PM IST)
                            </p>
                        </div>

                        <div className="flex items-center w-full sm:w-auto">
                            {!todayRecord?.checkIn ? (
                                <button
                                    onClick={() => handlePunch("checkin")}
                                    disabled={actionLoading}
                                    className="w-full sm:w-auto px-6 sm:px-8 py-3.5 sm:py-4 bg-primary hover:bg-blue-600 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-lg shadow-primary/25 transition-all active:scale-95 disabled:opacity-60"
                                >
                                    {actionLoading ? "Processing..." : "Clock In Now"}
                                </button>
                            ) : !todayRecord?.checkOut ? (
                                <button
                                    onClick={() => handlePunch("checkout")}
                                    disabled={actionLoading}
                                    className="w-full sm:w-auto px-6 sm:px-8 py-3.5 sm:py-4 bg-amber-500 hover:bg-amber-600 text-white font-black text-xs uppercase tracking-wider rounded-2xl shadow-lg shadow-amber-500/25 transition-all active:scale-95 disabled:opacity-60"
                                >
                                    {actionLoading ? "Processing..." : "Clock Out"}
                                </button>
                            ) : (
                                <span className="w-full sm:w-auto text-center px-6 py-3 bg-emerald-100 text-emerald-800 font-black text-xs uppercase rounded-2xl">
                                    Today's Attendance Completed
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Attendance History Table */}
                    <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
                        <div className="p-4 sm:p-6 border-b border-slate-100">
                            <h3 className="text-base sm:text-lg font-black text-slate-900">My Attendance History</h3>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead>
                                    <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-400 font-black uppercase tracking-wider text-[10px]">
                                        <th className="py-4 px-6">Date</th>
                                        <th className="py-4 px-6">Check-In (IST)</th>
                                        <th className="py-4 px-6">Check-Out (IST)</th>
                                        <th className="py-4 px-6">Duration</th>
                                        <th className="py-4 px-6">Shift</th>
                                        <th className="py-4 px-6">Correction</th>
                                        <th className="py-4 px-6 text-right">Status</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
                                    {attendanceData.map((r) => (
                                        <tr key={r._id} className="hover:bg-slate-50/70">
                                            <td className="py-4 px-6 font-bold text-slate-900">{r.date}</td>
                                            <td className="py-4 px-6 font-semibold">{formatIST(r.checkIn)}</td>
                                            <td className="py-4 px-6 font-semibold">{formatIST(r.checkOut)}</td>
                                            <td className="py-4 px-6">
                                                {r.workDuration ? `${r.workDuration} mins` : "—"}
                                            </td>
                                            <td className="py-4 px-6 text-slate-500">{r.shift || "General Shift"}</td>
                                            <td className="py-4 px-6">
                                                {r.correctionRequest?.requested ? (
                                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                                                        r.correctionRequest.status === "Approved"
                                                            ? "bg-emerald-100 text-emerald-800"
                                                            : r.correctionRequest.status === "Rejected"
                                                            ? "bg-rose-100 text-rose-800"
                                                            : "bg-amber-100 text-amber-800"
                                                    }`}>
                                                        Correction: {r.correctionRequest.status}
                                                    </span>
                                                ) : (
                                                    <span className="text-slate-400">—</span>
                                                )}
                                            </td>
                                            <td className="py-4 px-6 text-right">
                                                <span
                                                    className={`px-3 py-1 rounded-full text-[11px] font-black ${
                                                        r.status === "Present"
                                                            ? "bg-emerald-100 text-emerald-800"
                                                            : r.status === "Late"
                                                            ? "bg-amber-100 text-amber-800"
                                                            : "bg-rose-100 text-rose-800"
                                                    }`}
                                                >
                                                    {r.status}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {/* Attendance Correction Request Modal (Employee) */}
            {showCorrectionModal && (
                <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
                    <div className="bg-white rounded-2xl sm:rounded-3xl max-w-lg w-full p-5 sm:p-8 shadow-2xl border border-slate-100 animate-in zoom-in-95 my-auto max-h-[92vh] overflow-y-auto">
                        <div className="flex items-center justify-between mb-4">
                            <h3 className="text-base sm:text-lg font-black text-slate-900">Request Attendance Correction</h3>
                            <button
                                onClick={() => setShowCorrectionModal(false)}
                                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:bg-slate-200"
                            >
                                ✕
                            </button>
                        </div>
                        <p className="text-xs text-slate-500 font-medium mb-6">
                            Submit a correction if your session was interrupted, power cut occurred, or logout was missed.
                        </p>

                        <form onSubmit={handleSubmitCorrection} className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">Date to Correct *</label>
                                <input
                                    type="date"
                                    required
                                    value={correctionForm.date}
                                    onChange={(e) => setCorrectionForm({ ...correctionForm, date: e.target.value })}
                                    className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none"
                                />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Proposed Check-In Time</label>
                                    <input
                                        type="datetime-local"
                                        value={correctionForm.proposedCheckIn}
                                        onChange={(e) => setCorrectionForm({ ...correctionForm, proposedCheckIn: e.target.value })}
                                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-slate-700 mb-1">Proposed Check-Out Time</label>
                                    <input
                                        type="datetime-local"
                                        value={correctionForm.proposedCheckOut}
                                        onChange={(e) => setCorrectionForm({ ...correctionForm, proposedCheckOut: e.target.value })}
                                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">Reason for Correction *</label>
                                <textarea
                                    rows="3"
                                    required
                                    value={correctionForm.reason}
                                    onChange={(e) => setCorrectionForm({ ...correctionForm, reason: e.target.value })}
                                    placeholder="E.g., Laptop battery died unexpectedly during field visit..."
                                    className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-primary/20"
                                ></textarea>
                            </div>

                            <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-2 sm:gap-3 pt-4 border-t border-slate-100">
                                <button
                                    type="button"
                                    onClick={() => setShowCorrectionModal(false)}
                                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-100 text-center"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={actionLoading}
                                    className="w-full sm:w-auto px-6 py-2.5 bg-primary text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-md hover:bg-blue-600 transition-all disabled:opacity-60 text-center"
                                >
                                    {actionLoading ? "Submitting..." : "Submit Correction Request"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Admin Review Correction Modal */}
            {selectedCorrection && (
                <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl max-w-md w-full p-8 shadow-2xl border border-slate-100 animate-in zoom-in-95">
                        <h3 className="text-lg font-black text-slate-900 mb-2">Review Attendance Correction</h3>
                        <p className="text-xs text-slate-500 mb-4">
                            Employee: <strong>{selectedCorrection.user?.name}</strong> for date <strong>{selectedCorrection.date}</strong>
                        </p>

                        <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs mb-4 space-y-1">
                            <span className="text-[10px] uppercase font-bold text-slate-400 block">Reason</span>
                            <p className="text-slate-800 font-medium">{selectedCorrection.correctionRequest?.reason}</p>
                        </div>

                        <form onSubmit={handleReviewCorrection} className="space-y-4 text-xs">
                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-2">Action</label>
                                <div className="grid grid-cols-2 gap-3">
                                    <button
                                        type="button"
                                        onClick={() => setReviewStatus("Approved")}
                                        className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider border ${
                                            reviewStatus === "Approved"
                                                ? "bg-emerald-600 text-white border-emerald-600 shadow-sm"
                                                : "bg-white text-slate-600 border-slate-200"
                                        }`}
                                    >
                                        Approve
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setReviewStatus("Rejected")}
                                        className={`py-2.5 rounded-xl text-xs font-black uppercase tracking-wider border ${
                                            reviewStatus === "Rejected"
                                                ? "bg-rose-600 text-white border-rose-600 shadow-sm"
                                                : "bg-white text-slate-600 border-slate-200"
                                        }`}
                                    >
                                        Reject
                                    </button>
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">Admin Remark</label>
                                <textarea
                                    rows="2"
                                    value={adminComment}
                                    onChange={(e) => setAdminComment(e.target.value)}
                                    placeholder="Optional remark for the employee..."
                                    className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none"
                                ></textarea>
                            </div>

                            <div className="flex justify-end space-x-3 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setSelectedCorrection(null)}
                                    className="px-4 py-2 text-xs font-bold text-slate-500"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={reviewLoading}
                                    className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-black uppercase tracking-wider"
                                >
                                    {reviewLoading ? "Saving..." : `Confirm ${reviewStatus}`}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Clear Attendance Options Modal */}
            {clearModalRecord && (
                <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border border-slate-100 animate-in zoom-in-95">
                        <div className="flex items-start justify-between">
                            <div>
                                <span className="text-[10px] uppercase font-black tracking-widest text-amber-600 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200">
                                    Attendance Clear Action
                                </span>
                                <h3 className="text-lg font-black text-slate-900 mt-2">
                                    {clearModalRecord.user?.name || "Employee"}
                                </h3>
                                <p className="text-xs text-slate-500 font-semibold mt-0.5">
                                    Date: {clearModalRecord.date} | Emp ID: {clearModalRecord.user?.employeeId || "—"}
                                </p>
                            </div>
                            <button
                                onClick={() => setClearModalRecord(null)}
                                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="my-5 p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80 text-xs space-y-1.5">
                            <div className="flex justify-between">
                                <span className="text-slate-500 font-medium">Clock In:</span>
                                <span className="font-bold text-slate-800">{formatIST(clearModalRecord.checkIn)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-500 font-medium">Clock Out:</span>
                                <span className="font-bold text-slate-800">{formatIST(clearModalRecord.checkOut)}</span>
                            </div>
                            <div className="flex justify-between">
                                <span className="text-slate-500 font-medium">Current Status:</span>
                                <span className="font-bold text-emerald-600">{clearModalRecord.status}</span>
                            </div>
                        </div>

                        <p className="text-xs font-bold text-slate-700 mb-3">
                            Select what you would like to clear:
                        </p>

                        <div className="space-y-3">
                            {/* Option 1: Clear Punch Out Only */}
                            <button
                                type="button"
                                disabled={clearActionLoading || !clearModalRecord.checkOut}
                                onClick={async () => {
                                    setClearActionLoading(true);
                                    const empIdent = clearModalRecord.user?.employeeId || clearModalRecord.user?._id;
                                    try {
                                        const res = await API.post(`/attendance/reset-today/${empIdent}`, { clearType: "punch_out_only" });
                                        toast.success(res.data.message || "Punch Out cleared! Employee shift is active again.");
                                        setClearModalRecord(null);
                                        fetchData();
                                    } catch (err) {
                                        toast.error(err.response?.data?.message || "Failed to clear punch out");
                                    } finally {
                                        setClearActionLoading(false);
                                    }
                                }}
                                className={`w-full p-3.5 rounded-2xl border text-left flex items-start space-x-3 transition-all ${
                                    !clearModalRecord.checkOut
                                        ? "opacity-50 cursor-not-allowed bg-slate-50 border-slate-200"
                                        : "bg-blue-50/50 hover:bg-blue-50 border-blue-200 hover:border-blue-400 group"
                                }`}
                            >
                                <div className="p-2 rounded-xl bg-blue-100 text-blue-700 mt-0.5">
                                    <Clock className="w-4 h-4" />
                                </div>
                                <div className="flex-1">
                                    <div className="text-xs font-black text-slate-900 group-hover:text-blue-700">
                                        Clear Punch Out Only (Resume Shift)
                                    </div>
                                    <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed font-medium">
                                        Preserves the punch-in time. Only removes punch-out so the employee can resume their shift and clock out later.
                                    </p>
                                </div>
                            </button>

                            {/* Option 2: Clear Entire Day Record */}
                            <button
                                type="button"
                                disabled={clearActionLoading}
                                onClick={async () => {
                                    if (window.confirm(`Are you sure you want to completely clear today's attendance for ${clearModalRecord.user?.name}? Both Punch In & Punch Out will be deleted.`)) {
                                        setClearActionLoading(true);
                                        const empIdent = clearModalRecord.user?.employeeId || clearModalRecord.user?._id;
                                        try {
                                            const res = await API.post(`/attendance/reset-today/${empIdent}`, { clearType: "all" });
                                            toast.success(res.data.message || "Entire record cleared successfully!");
                                            setClearModalRecord(null);
                                            fetchData();
                                        } catch (err) {
                                            toast.error(err.response?.data?.message || "Failed to clear attendance");
                                        } finally {
                                            setClearActionLoading(false);
                                        }
                                    }
                                }}
                                className="w-full p-3.5 rounded-2xl border bg-rose-50/50 hover:bg-rose-50 border-rose-200 hover:border-rose-400 text-left flex items-start space-x-3 transition-all group"
                            >
                                <div className="p-2 rounded-xl bg-rose-100 text-rose-700 mt-0.5">
                                    <LogOut className="w-4 h-4" />
                                </div>
                                <div className="flex-1">
                                    <div className="text-xs font-black text-rose-900 group-hover:text-rose-700">
                                        Clear Entire Day Record (Punch In + Out)
                                    </div>
                                    <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed font-medium">
                                        Permanently clears all today's records for this employee. The employee will be able to Clock In completely fresh.
                                    </p>
                                </div>
                            </button>
                        </div>

                        <div className="mt-5 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setClearModalRecord(null)}
                                className="px-5 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-100"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Edit Attendance Record Modal */}
            {editModalRecord && (
                <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border border-slate-100 animate-in zoom-in-95">
                        <div className="flex items-start justify-between mb-4">
                            <div>
                                <span className="text-[10px] uppercase font-black tracking-widest text-blue-600 bg-blue-50 px-2.5 py-1 rounded-full border border-blue-200">
                                    Admin Edit
                                </span>
                                <h3 className="text-lg font-black text-slate-900 mt-2">
                                    Edit Attendance: {editModalRecord.user?.name}
                                </h3>
                                <p className="text-xs text-slate-500 font-semibold mt-0.5">
                                    Date: {editModalRecord.date}
                                </p>
                            </div>
                            <button
                                onClick={() => setEditModalRecord(null)}
                                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <form
                            onSubmit={async (e) => {
                                e.preventDefault();
                                setEditLoading(true);
                                try {
                                    const res = await API.put(`/attendance/${editModalRecord._id}`, editForm);
                                    toast.success(res.data.message || "Attendance updated successfully!");
                                    setEditModalRecord(null);
                                    fetchData();
                                } catch (err) {
                                    toast.error(err.response?.data?.message || "Failed to update attendance");
                                } finally {
                                    setEditLoading(false);
                                }
                            }}
                            className="space-y-4 text-xs"
                        >
                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">
                                    Clock In Time
                                </label>
                                <input
                                    type="datetime-local"
                                    value={editForm.checkIn}
                                    onChange={(e) => setEditForm({ ...editForm, checkIn: e.target.value })}
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">
                                    Clock Out Time (Blank = In Progress)
                                </label>
                                <input
                                    type="datetime-local"
                                    value={editForm.checkOut}
                                    onChange={(e) => setEditForm({ ...editForm, checkOut: e.target.value })}
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">
                                    Status
                                </label>
                                <select
                                    value={editForm.status}
                                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-primary/20"
                                >
                                    <option value="Present">Present</option>
                                    <option value="Late">Late</option>
                                    <option value="Half-Day">Half-Day</option>
                                    <option value="Absent">Absent</option>
                                </select>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">
                                    Shift
                                </label>
                                <input
                                    type="text"
                                    value={editForm.shift}
                                    onChange={(e) => setEditForm({ ...editForm, shift: e.target.value })}
                                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:ring-2 focus:ring-primary/20"
                                    placeholder="e.g. General Shift (09:30 - 18:30)"
                                />
                            </div>

                            <div className="flex justify-end space-x-3 pt-3">
                                <button
                                    type="button"
                                    onClick={() => setEditModalRecord(null)}
                                    className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 rounded-xl"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={editLoading}
                                    className="px-5 py-2.5 bg-primary hover:bg-blue-600 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-md shadow-primary/25 disabled:opacity-50"
                                >
                                    {editLoading ? "Saving..." : "Save Changes"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Day Detail & Inactivity Breakdown Modal */}
            {dayDetailModal && (
                <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto">
                    <div className="bg-white rounded-3xl max-w-xl w-full p-6 sm:p-8 shadow-2xl border border-slate-100 animate-in zoom-in-95 my-auto max-h-[90vh] overflow-y-auto">
                        <div className="flex items-start justify-between gap-3 mb-5">
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-[10px] uppercase font-black tracking-widest text-primary bg-primary/10 px-2.5 py-1 rounded-full">
                                        Daily Attendance &amp; Inactivity
                                    </span>
                                    <span
                                        className={`px-2.5 py-1 rounded-full text-[10px] font-black ${
                                            dayDetailModal.day.status === "Present"
                                                ? "bg-emerald-100 text-emerald-800"
                                                : dayDetailModal.day.status === "Late"
                                                ? "bg-amber-100 text-amber-800"
                                                : dayDetailModal.day.status === "Half-Day"
                                                ? "bg-purple-100 text-purple-800"
                                                : dayDetailModal.day.status === "Leave"
                                                ? "bg-sky-100 text-sky-800"
                                                : dayDetailModal.day.status === "Weekend"
                                                ? "bg-slate-100 text-slate-600"
                                                : "bg-rose-100 text-rose-800"
                                        }`}
                                    >
                                        {dayDetailModal.day.status}
                                    </span>
                                </div>
                                <h3 className="text-lg font-black text-slate-900 mt-2">
                                    {dayDetailModal.employee.name}
                                </h3>
                                <p className="text-xs text-slate-500 font-semibold">
                                    {dayDetailModal.employee.employeeId} · {dayDetailModal.employee.department} ·{" "}
                                    <strong className="text-slate-700">
                                        {moment(dayDetailModal.day.date, "YYYY-MM-DD").format("DD MMM YYYY (ddd)")}
                                    </strong>
                                </p>
                            </div>
                            <button
                                onClick={() => setDayDetailModal(null)}
                                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Top Stats */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
                            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/70">
                                <span className="text-[10px] font-bold text-slate-400 uppercase block">Clock In (IST)</span>
                                <span className="text-xs font-black text-slate-900 mt-0.5 block">
                                    {dayDetailModal.day.checkIn ? formatISTTime(dayDetailModal.day.checkIn) : "—"}
                                </span>
                            </div>
                            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/70">
                                <span className="text-[10px] font-bold text-slate-400 uppercase block">Clock Out (IST)</span>
                                <span className="text-xs font-black text-slate-900 mt-0.5 block">
                                    {dayDetailModal.day.checkOut ? formatISTTime(dayDetailModal.day.checkOut) : "—"}
                                </span>
                            </div>
                            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200/70">
                                <span className="text-[10px] font-bold text-slate-400 uppercase block">Work Duration</span>
                                <span className="text-xs font-black text-primary mt-0.5 block">
                                    {dayDetailModal.day.workDuration > 0
                                        ? `${formatDurationShort(dayDetailModal.day.workDuration)} (${dayDetailModal.day.workDuration}m)`
                                        : "—"}
                                </span>
                            </div>
                            <div
                                className={`p-3 rounded-2xl border ${
                                    dayDetailModal.day.totalInactiveMinutes > 0
                                        ? "bg-rose-50 border-rose-200"
                                        : "bg-emerald-50 border-emerald-200"
                                }`}
                            >
                                <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Inactive</span>
                                <span
                                    className={`text-xs font-black mt-0.5 block ${
                                        dayDetailModal.day.totalInactiveMinutes > 0 ? "text-rose-700" : "text-emerald-700"
                                    }`}
                                >
                                    {dayDetailModal.day.totalInactiveMinutes > 0
                                        ? `${formatDurationShort(dayDetailModal.day.totalInactiveMinutes)} (${dayDetailModal.day.inactiveCount}x)`
                                        : "0 mins"}
                                </span>
                            </div>
                        </div>

                        {/* Inactivity Intervals List (From -> To) */}
                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                                    <AlertTriangle size={14} className="text-rose-600" />
                                    <span>Inactivity Time Windows (IST)</span>
                                </h4>
                                <span className="text-[11px] font-bold text-slate-400">
                                    {dayDetailModal.day.inactivityIntervals?.length || 0} interval(s)
                                </span>
                            </div>

                            {dayDetailModal.day.inactivityIntervals && dayDetailModal.day.inactivityIntervals.length > 0 ? (
                                <div className="space-y-2.5">
                                    {dayDetailModal.day.inactivityIntervals.map((interval, idx) => (
                                        <div
                                            key={interval._id || idx}
                                            className="p-3.5 rounded-2xl bg-rose-50/70 border border-rose-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                        >
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-black">
                                                        #{idx + 1}
                                                    </span>
                                                    <span className="text-xs font-black text-slate-900">
                                                        {formatISTTime(interval.inactiveFrom)} →{" "}
                                                        {interval.inactiveTo ? formatISTTime(interval.inactiveTo) : "Ongoing"}
                                                    </span>
                                                </div>
                                                {(interval.resolutionReason || interval.adminNotes) && (
                                                    <p className="text-[11px] text-slate-600 font-medium mt-1">
                                                        {interval.resolutionReason}
                                                        {interval.adminNotes ? ` — Note: ${interval.adminNotes}` : ""}
                                                    </p>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                <span className="px-2.5 py-1 rounded-xl bg-white border border-rose-200 text-rose-700 text-[11px] font-black">
                                                    {interval.durationMinutes} mins
                                                </span>
                                                <span
                                                    className={`px-2 py-1 rounded-xl text-[10px] font-black ${
                                                        interval.status === "active"
                                                            ? "bg-rose-600 text-white"
                                                            : "bg-emerald-100 text-emerald-800"
                                                    }`}
                                                >
                                                    {interval.status === "active" ? "Active" : "Resolved"}
                                                </span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-xs font-bold text-emerald-800 flex items-center gap-2">
                                    <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                                    <span>No inactivity intervals recorded on this day.</span>
                                </div>
                            )}
                        </div>

                        {/* Authorized Breaks Section (if any) */}
                        {dayDetailModal.day.breaks && dayDetailModal.day.breaks.length > 0 && (
                            <div className="mt-5 space-y-2">
                                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                                    <Coffee size={14} className="text-amber-600" />
                                    <span>Authorized Breaks ({dayDetailModal.day.totalBreakMinutes || 0} mins total)</span>
                                </h4>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {dayDetailModal.day.breaks.map((b, i) => (
                                        <div
                                            key={b._id || i}
                                            className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[11px] flex items-center justify-between"
                                        >
                                            <div>
                                                <span className="font-black text-amber-900 capitalize">{b.breakType} Break</span>
                                                <span className="block text-slate-600 font-semibold">
                                                    {formatISTTime(b.startTime)} → {b.endTime ? formatISTTime(b.endTime) : "Active"}
                                                </span>
                                            </div>
                                            <span className="font-black text-amber-800">{b.durationMinutes || 0}m</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="mt-6 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setDayDetailModal(null)}
                                className="px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-black transition-all"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Monthly Employee Inactivity Summary Modal */}
            {monthInactivityModal && (
                <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto">
                    <div className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl border border-slate-100 animate-in zoom-in-95 my-auto max-h-[90vh] overflow-y-auto">
                        <div className="flex items-start justify-between gap-3 mb-5">
                            <div>
                                <span className="text-[10px] uppercase font-black tracking-widest text-rose-600 bg-rose-50 px-2.5 py-1 rounded-full border border-rose-200">
                                    Monthly Inactivity Breakdown
                                </span>
                                <h3 className="text-lg font-black text-slate-900 mt-2">
                                    {monthInactivityModal.employee.name}
                                </h3>
                                <p className="text-xs text-slate-500 font-semibold">
                                    {monthlyReport?.monthLabel} · Total Inactive:{" "}
                                    <strong className="text-rose-700">
                                        {formatDurationShort(monthInactivityModal.summary.totalInactiveMinutes)} (
                                        {monthInactivityModal.summary.totalInactiveAlerts} alerts)
                                    </strong>
                                </p>
                            </div>
                            <button
                                onClick={() => setMonthInactivityModal(null)}
                                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        {monthInactivityModal.activeDays.length > 0 ? (
                            <div className="space-y-3">
                                {monthInactivityModal.activeDays.map((d) => (
                                    <div key={d.date} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                                        <div className="flex items-center justify-between">
                                            <span className="text-xs font-black text-slate-900">
                                                {moment(d.date, "YYYY-MM-DD").format("DD MMM YYYY (ddd)")}
                                            </span>
                                            <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-black">
                                                Total: {d.totalInactiveMinutes} mins
                                            </span>
                                        </div>
                                        <div className="space-y-1.5">
                                            {d.inactivityIntervals.map((iv, idx) => (
                                                <div
                                                    key={iv._id || idx}
                                                    className="p-2.5 rounded-xl bg-white border border-rose-100 flex items-center justify-between text-[11px]"
                                                >
                                                    <span className="font-bold text-slate-800">
                                                        #{idx + 1}: {formatISTTime(iv.inactiveFrom)} →{" "}
                                                        {iv.inactiveTo ? formatISTTime(iv.inactiveTo) : "Ongoing"}
                                                    </span>
                                                    <span className="font-black text-rose-700">{iv.durationMinutes} mins</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="p-6 rounded-2xl bg-emerald-50 border border-emerald-200 text-center text-xs font-bold text-emerald-800">
                                Zero inactivity alerts recorded for {monthInactivityModal.employee.name} in {monthlyReport?.monthLabel}.
                            </div>
                        )}

                        <div className="mt-6 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setMonthInactivityModal(null)}
                                className="px-5 py-2.5 bg-slate-900 hover:bg-black text-white rounded-xl text-xs font-black transition-all"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Attendance;
