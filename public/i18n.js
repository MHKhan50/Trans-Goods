// English and Urdu text. Every string the user sees comes from here.
const STRINGS = {
  en: {
    tagline: "Move furniture, shop stock or a whole house — fixed fare, live tracking.",
    signIn: "Sign in", createAccount: "Create account", signOut: "Sign out",
    name: "Full name", phone: "Mobile number", password: "Password (8+ characters)",
    iAm: "I want to", roleCustomer: "Book a vehicle", roleDriver: "Drive and earn",
    vehicleType: "My vehicle", plate: "Number plate", noAccount: "New here?", haveAccount: "Already registered?",
    pickup: "Pickup", dropoff: "Drop-off", searchPlace: "Search a place or tap the map",
    useMyLocation: "Use my location", chooseOnMap: "Tap the map to set", helpers: "Loading helpers",
    when: "When", now: "Now", schedule: "Schedule", notes: "Notes for the driver (optional)",
    notesPlaceholder: "e.g. fridge, 2 beds, 3rd floor",
    chooseVehicle: "Choose a vehicle", capacity: "up to {kg} kg", book: "Book for {fare}",
    getQuotes: "Set pickup and drop-off to see fares", nearbyDrivers: "{n} driver(s) nearby", noNearby: "No drivers online nearby right now",
    yourBooking: "Your booking", findingDriver: "Finding a driver…", driver: "Driver", customer: "Customer",
    call: "Call", cancel: "Cancel booking", confirmCancel: "Cancel this booking?",
    status_requested: "Requested", status_accepted: "Driver on the way", status_arrived: "Driver arrived",
    status_loading: "Loading", status_in_transit: "On the way", status_delivered: "Delivered", status_cancelled: "Cancelled",
    rate: "Rate your driver", rateThanks: "Thank you for rating", comment: "Comment (optional)", send: "Send",
    history: "History", noHistory: "No trips yet", book_tab: "Book", requests_tab: "Jobs",
    online: "Online", offline: "Offline", goOnline: "Go online", goOffline: "Go offline",
    locationOn: "Sharing your location", locationOff: "Location is off — allow location to receive nearby jobs",
    openJobs: "Open jobs", noJobs: "No jobs right now. New jobs appear here automatically.", accept: "Accept",
    away: "{km} km away", scheduledFor: "Scheduled: {time}", asap: "As soon as possible",
    next_arrived: "I have arrived", next_loading: "Start loading", next_in_transit: "Start trip", next_delivered: "Delivered",
    navigate: "Directions", trips: "Trips", earnings: "Earnings", rating: "Rating",
    fare: "Fare", distance: "Distance", helpersN: "{n} helper(s)", km: "{km} km", byRoad: "by road", estimated: "estimated", minutes: "about {min} min",
    night: "includes 10% night charge", fixedFare: "Fixed fare — pay the driver in cash after delivery.",
    offlineMsg: "You are offline. Showing saved data.", mapUnavailable: "Map could not load. You can still search places by name.",
    notesShort: "Notes", bookAgain: "Book again",
    errorGeneric: "Something went wrong. Please try again.", searching: "Searching…", noResults: "No places found",
    vehicle_loader: "Loader rickshaw", vehicle_pickup: "Suzuki pickup", vehicle_mazda: "Mazda (Shehzore)", vehicle_truck: "Truck",
    cnic: "CNIC number", licenceNo: "Driving licence number", papersNote: "The TransGoods office checks your CNIC and licence before you can take jobs.",
    pendingTitle: "Waiting for verification", pendingBody: "The TransGoods office is checking your CNIC and licence. You can go online once your account is verified.",
    suspendedTitle: "Account suspended", suspendedBody: "Your account is suspended. Please contact the TransGoods office.", reason: "Reason",
    verifiedNow: "Your account is verified. You can go online now.",
    office_tab: "Overview", drivers_tab: "Drivers", bookings_tab: "Bookings",
    today: "Today", last7: "Last 7 days", bookingsN: "Bookings", deliveredN: "Delivered", cancelledN: "Cancelled", activeN: "Active",
    deliveredFares: "Delivered fares", customersN: "Customers", driversOnline: "Drivers online",
    dstatus_pending: "Pending", dstatus_verified: "Verified", dstatus_suspended: "Suspended", all: "All",
    verify: "Verify", suspend: "Suspend", reinstate: "Reinstate", suspendReason: "Reason for suspension",
    cancelReason: "Reason for cancelling this booking", stopTrip: "Cancel booking", busy: "On a trip",
    noDrivers: "No drivers here", noBookings: "No bookings here", registered: "Registered",
    smsCode: "Code from SMS", sendCode: "Send code", sendAgain: "Send again", codeSent: "Code sent by SMS",
    alertsDriver: "Alert me about new jobs", alertsCustomer: "Alert me about this booking", alertsOn: "Alerts are on", alertsBlocked: "Notifications are blocked in your browser settings",
    forgot: "Forgot password?", resetTitle: "Reset password", newPassword: "New password (8+ characters)", resetPassword: "Save new password",
  },
  ur: {
    tagline: "فرنیچر، دکان کا سامان یا پورا گھر — طے شدہ کرایہ، لائیو ٹریکنگ۔",
    signIn: "لاگ ان", createAccount: "اکاؤنٹ بنائیں", signOut: "لاگ آؤٹ",
    name: "پورا نام", phone: "موبائل نمبر", password: "پاس ورڈ (کم از کم 8 حروف)",
    iAm: "میں چاہتا ہوں", roleCustomer: "گاڑی بک کرنا", roleDriver: "گاڑی چلا کر کمانا",
    vehicleType: "میری گاڑی", plate: "نمبر پلیٹ", noAccount: "نئے ہیں؟", haveAccount: "پہلے سے رجسٹرڈ ہیں؟",
    pickup: "سامان کہاں سے", dropoff: "سامان کہاں تک", searchPlace: "جگہ تلاش کریں یا نقشے پر ٹیپ کریں",
    useMyLocation: "میری موجودہ جگہ", chooseOnMap: "نقشے پر ٹیپ کریں", helpers: "مزدور",
    when: "کب", now: "ابھی", schedule: "وقت مقرر کریں", notes: "ڈرائیور کے لیے ہدایت (اختیاری)",
    notesPlaceholder: "مثلاً فریج، 2 بیڈ، تیسری منزل",
    chooseVehicle: "گاڑی منتخب کریں", capacity: "{kg} کلو تک", book: "{fare} میں بک کریں",
    getQuotes: "کرایہ دیکھنے کے لیے دونوں جگہیں منتخب کریں", nearbyDrivers: "قریب {n} ڈرائیور", noNearby: "ابھی قریب کوئی ڈرائیور آن لائن نہیں",
    yourBooking: "آپ کی بکنگ", findingDriver: "ڈرائیور تلاش ہو رہا ہے…", driver: "ڈرائیور", customer: "گاہک",
    call: "کال کریں", cancel: "بکنگ منسوخ کریں", confirmCancel: "کیا یہ بکنگ منسوخ کرنی ہے؟",
    status_requested: "درخواست بھیجی گئی", status_accepted: "ڈرائیور آ رہا ہے", status_arrived: "ڈرائیور پہنچ گیا",
    status_loading: "سامان لوڈ ہو رہا ہے", status_in_transit: "راستے میں", status_delivered: "پہنچا دیا گیا", status_cancelled: "منسوخ",
    rate: "ڈرائیور کو ریٹنگ دیں", rateThanks: "ریٹنگ کا شکریہ", comment: "تبصرہ (اختیاری)", send: "بھیجیں",
    history: "تاریخچہ", noHistory: "ابھی کوئی سفر نہیں", book_tab: "بکنگ", requests_tab: "کام",
    online: "آن لائن", offline: "آف لائن", goOnline: "آن لائن ہوں", goOffline: "آف لائن ہوں",
    locationOn: "آپ کی جگہ شیئر ہو رہی ہے", locationOff: "لوکیشن بند ہے — قریبی کام کے لیے لوکیشن کی اجازت دیں",
    openJobs: "دستیاب کام", noJobs: "ابھی کوئی کام نہیں۔ نیا کام یہاں خود آ جائے گا۔", accept: "قبول کریں",
    away: "{km} کلومیٹر دور", scheduledFor: "مقررہ وقت: {time}", asap: "جتنی جلدی ہو سکے",
    next_arrived: "میں پہنچ گیا", next_loading: "لوڈنگ شروع", next_in_transit: "سفر شروع", next_delivered: "سامان پہنچا دیا",
    navigate: "راستہ", trips: "سفر", earnings: "کمائی", rating: "ریٹنگ",
    fare: "کرایہ", distance: "فاصلہ", helpersN: "{n} مزدور", km: "{km} کلومیٹر", byRoad: "سڑک کے راستے", estimated: "اندازاً", minutes: "تقریباً {min} منٹ",
    night: "رات کا 10% شامل", fixedFare: "طے شدہ کرایہ — سامان پہنچنے کے بعد ڈرائیور کو نقد ادا کریں۔",
    offlineMsg: "انٹرنیٹ نہیں ہے۔ محفوظ ڈیٹا دکھایا جا رہا ہے۔", mapUnavailable: "نقشہ لوڈ نہیں ہو سکا۔ آپ نام سے جگہ تلاش کر سکتے ہیں۔",
    notesShort: "ہدایت", bookAgain: "دوبارہ بک کریں",
    errorGeneric: "کچھ غلط ہو گیا۔ دوبارہ کوشش کریں۔", searching: "تلاش ہو رہی ہے…", noResults: "کوئی جگہ نہیں ملی",
    vehicle_loader: "لوڈر رکشہ", vehicle_pickup: "سوزوکی پک اپ", vehicle_mazda: "مزدا (شہزور)", vehicle_truck: "ٹرک",
    cnic: "شناختی کارڈ نمبر", licenceNo: "ڈرائیونگ لائسنس نمبر", papersNote: "کام لینے سے پہلے ٹرانس گُڈز دفتر آپ کا شناختی کارڈ اور لائسنس چیک کرے گا۔",
    pendingTitle: "تصدیق کا انتظار", pendingBody: "ٹرانس گُڈز دفتر آپ کا شناختی کارڈ اور لائسنس چیک کر رہا ہے۔ تصدیق کے بعد آپ آن لائن ہو سکیں گے۔",
    suspendedTitle: "اکاؤنٹ معطل", suspendedBody: "آپ کا اکاؤنٹ معطل ہے۔ براہ کرم ٹرانس گُڈز دفتر سے رابطہ کریں۔", reason: "وجہ",
    verifiedNow: "آپ کا اکاؤنٹ تصدیق ہو گیا۔ اب آپ آن لائن ہو سکتے ہیں۔",
    office_tab: "خلاصہ", drivers_tab: "ڈرائیور", bookings_tab: "بکنگز",
    today: "آج", last7: "پچھلے 7 دن", bookingsN: "بکنگز", deliveredN: "پہنچائی گئیں", cancelledN: "منسوخ", activeN: "جاری",
    deliveredFares: "مکمل سفر کا کرایہ", customersN: "گاہک", driversOnline: "آن لائن ڈرائیور",
    dstatus_pending: "زیر تصدیق", dstatus_verified: "تصدیق شدہ", dstatus_suspended: "معطل", all: "سب",
    verify: "تصدیق کریں", suspend: "معطل کریں", reinstate: "بحال کریں", suspendReason: "معطلی کی وجہ",
    cancelReason: "بکنگ منسوخ کرنے کی وجہ", stopTrip: "بکنگ منسوخ کریں", busy: "سفر پر",
    noDrivers: "کوئی ڈرائیور نہیں", noBookings: "کوئی بکنگ نہیں", registered: "رجسٹریشن",
    smsCode: "ایس ایم ایس کوڈ", sendCode: "کوڈ بھیجیں", sendAgain: "دوبارہ بھیجیں", codeSent: "کوڈ ایس ایم ایس پر بھیج دیا گیا",
    alertsDriver: "نئے کام کی اطلاع دیں", alertsCustomer: "اس بکنگ کی اطلاع دیں", alertsOn: "اطلاعات آن ہیں", alertsBlocked: "براؤزر کی سیٹنگ میں اطلاعات بند ہیں",
    forgot: "پاس ورڈ بھول گئے؟", resetTitle: "نیا پاس ورڈ", newPassword: "نیا پاس ورڈ (کم از کم 8 حروف)", resetPassword: "نیا پاس ورڈ محفوظ کریں",
  },
};

let lang = "en";
try { lang = localStorage.getItem("tg.lang") === "ur" ? "ur" : "en"; } catch { /* storage unavailable */ }

export function getLang() { return lang; }

export function setLang(next) {
  lang = next === "ur" ? "ur" : "en";
  try { localStorage.setItem("tg.lang", lang); } catch { /* ignore */ }
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ur" ? "rtl" : "ltr";
}

export function t(key, vars = {}) {
  const s = STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}

export function money(n) {
  return `Rs ${Number(n).toLocaleString(lang === "ur" ? "ur-PK" : "en-PK")}`;
}

export function dateTime(ms) {
  return new Date(ms).toLocaleString(lang === "ur" ? "ur-PK" : "en-PK", { dateStyle: "medium", timeStyle: "short" });
}

setLang(lang);
