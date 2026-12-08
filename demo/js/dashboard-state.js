/**
 * dashboard-state.js
 * Shared global state for the dashboard.
 * All other dashboard modules read/write these variables.
 */

// ── Core State ────────────────────────────────────────────────────────────────
let map = null;
let clusterGroup = null;
let currentTileLayer = null;
let devices = [];
let markers = {};
let polylines = {};
let selectedDevice = null;
let followedDeviceId = null;
let currentUser = null;
let ws = null;

// ── Sorting ───────────────────────────────────────────────────────────────────
let currentSort = 'name';

// ── Alerts ────────────────────────────────────────────────────────────────────
let loadedAlerts = [];

// ── History ───────────────────────────────────────────────────────────────────
let historyDeviceId = null;
let historyStartTime = null;
let historyEndTime = null;
let historyData = [];
let historyTrips = [];
let historyIndex = 0;
let historyBatchOffset = 0;
let historyHasNext = false;
let HISTORY_BATCH_SIZE = 2000;
let playbackInterval = null;
let currentHistoryTab = 'trips';
let tripColorMap = {}; // trip_id → color, shared between loadHistory and loadTripsForHistory
let historyMultiDevices = [];
let historyMultiTracks = {};   // deviceId -> { device, color, data, times, layer, marker }
let historyMultiTimeline = []; // sorted epoch-ms timestamps for multi-vehicle playback

// ── Marker animations ─────────────────────────────────────────────────────────
let markerAnimations = {};