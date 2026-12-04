/*
  FareScout price data
  --------------------
  Every ride app here is described by a "rate card": the numbers the app uses
  to work out a fare.

    fare = base + (km x per-km rate) + (minutes x per-minute rate)
    then: at least the minimum fare, plus any booking / platform fee

  Ride apps change prices all the time and most don't publish their numbers,
  so each rate card has a confidence level:
    high = taken from the company's own published rates
    med  = from recent news / comparison articles
    low  = rough estimate - tap "I got a real price" once and FareScout
           tunes itself to the real app

  Field guide
    kind      eco | saver | comfort | xl | premium | taxi | bike | rickshaw
    seats     how many passengers fit
    base, km, min, minFare, fee     money values in the country's currency
    feeTiers  [[upTo, fee], ...]    fee that depends on the fare size
    feePeak   booking fee used in peak hours
    meter     for metered taxis: { flag, flagKm, km, wait, night, peak }
              km can be a number or tiers [[upToKm, rate], ...]
              wait = charge per minute spent crawling in traffic
    like      "appId/serviceId" - price this service relative to another one
    factor    multiplier used together with "like"
    dyn       typical demand multiplier always present in this market
    peakMid   typical extra multiplier in peak hours (default 1.15)
    surgeMax  worst realistic surge multiplier (default 1.6)
    bid       true = you offer your own price (inDrive style)
    cities    per-city overrides, e.g. { syd: { km: 1.85 } }
*/
window.FARE_DATA = {
  updated: "4 December 2026",

  countries: {

    /* ------------------------------------------------------------------ */
    MY: {
      name: "Malaysia", currency: "MYR", symbol: "RM", step: 0.5, region: "my",
      tz: "Asia/Kuala_Lumpur", center: [3.139, 101.687],
      weekend: [0, 6], peaks: [[7, 9], [17, 20]], night: [0, 6],
      traffic: { off: 1.3, peak: 1.65, night: 1.05 },
      ref: "grab/justgrab",
      cities: [
        { id: "kv", name: "Klang Valley", lat: 3.10, lng: 101.62, r: 55 },
        { id: "pg", name: "Penang", lat: 5.38, lng: 100.30, r: 35 },
        { id: "jb", name: "Johor Bahru", lat: 1.49, lng: 103.74, r: 35 },
        { id: "kk", name: "Kota Kinabalu", lat: 5.98, lng: 116.07, r: 30 },
        { id: "kch", name: "Kuching", lat: 1.55, lng: 110.35, r: 30 },
        { id: "mlk", name: "Melaka", lat: 2.20, lng: 102.25, r: 30 },
        { id: "ipoh", name: "Ipoh", lat: 4.60, lng: 101.08, r: 30 }
      ],
      apps: [
        {
          id: "grab", name: "Grab", color: "#00B14F", link: "grab",
          store: { term: "Grab superapp", match: "^Grab" }, play: "com.grabtaxi.passenger",
          services: [
            { id: "saver", name: "GrabCar Saver", kind: "saver", seats: 4, like: "grab/justgrab", factor: 0.9, conf: "low", note: "Cheaper tier, longer waits" },
            { id: "justgrab", name: "JustGrab", kind: "eco", seats: 4, base: 2, km: 0.25, min: 0.43, minFare: 5, fee: 0, dyn: 1.2, surgeMax: 1.8, conf: "med", src: 0,
              note: "Klang Valley card: RM2 + 25 sen/km + 43 sen/min, plus the usual demand pricing (KLCC to KL Sentral is typically RM10-15)" },
            { id: "car6", name: "GrabCar 6", kind: "xl", seats: 6, like: "grab/justgrab", factor: 1.5, conf: "low" },
            { id: "premium", name: "GrabCar Premium", kind: "premium", seats: 4, like: "grab/justgrab", factor: 1.7, conf: "low" }
          ]
        },
        {
          id: "bolt", name: "Bolt", color: "#34D186",
          store: { term: "Bolt Request a Ride", match: "^Bolt" }, play: "ee.mtakso.client",
          services: [
            { id: "bolt", name: "Bolt", kind: "eco", seats: 4, base: 1.5, km: 0.5, min: 0.3, minFare: 6, fee: 0, peakMid: 1.05, surgeMax: 1.3, conf: "low", src: 2,
              note: "Bolt says tolls are already included in its upfront price" },
            { id: "comfort", name: "Bolt Comfort", kind: "comfort", seats: 4, like: "bolt/bolt", factor: 1.35, conf: "low" },
            { id: "xl", name: "Bolt XL", kind: "xl", seats: 6, like: "bolt/bolt", factor: 1.7, conf: "low" }
          ]
        },
        {
          id: "airasia", name: "AirAsia MOVE (Ride)", color: "#E31E24",
          store: { term: "airasia MOVE", match: "airasia|AirAsia" }, play: "com.airasia.mobile",
          services: [
            { id: "ride", name: "airasia ride", kind: "eco", seats: 4, base: 1.5, km: 0.65, min: 0.15, minFare: 5, fee: 0, peakMid: 1.05, surgeMax: 1.3, conf: "low", src: 3,
              note: "Launched at about RM1 per km, tolls extra; promises no big surge" }
          ]
        },
        {
          id: "indrive", name: "inDrive", color: "#C1F11D",
          store: { term: "inDrive rides", match: "inDrive|inDriver" }, play: "sinet.startup.inDriver",
          services: [
            { id: "car", name: "inDrive (you offer a price)", kind: "eco", seats: 4, like: "grab/justgrab", factor: 0.85, bid: true, conf: "low",
              note: "You type an offer and drivers accept or counter. Price shown = a realistic offer." }
          ]
        },
        {
          id: "maxim", name: "Maxim", color: "#FFC400",
          store: { term: "Maxim taxi delivery", match: "^maxim|^Maxim" },
          services: [
            { id: "car", name: "Maxim Economy", kind: "eco", seats: 4, base: 2.5, km: 0.8, min: 0.15, minFare: 6, fee: 0, peakMid: 1.08, surgeMax: 1.4, conf: "low", src: 4,
              note: "Often cheaper for short trips; strong outside Klang Valley" }
          ]
        },
        {
          id: "mycar", name: "MyCar", color: "#1E4DD8",
          store: { term: "MyCar Malaysia e-hailing", match: "MyCar" },
          services: [
            { id: "car", name: "MyCar", kind: "eco", seats: 4, like: "grab/justgrab", factor: 0.92, conf: "low" }
          ]
        },
        {
          id: "ezcab", name: "EzCab (taxi)", color: "#F28C00",
          store: { term: "EzCab", match: "EzCab|Ezcab" },
          services: [
            { id: "taxi", name: "EzCab metered taxi", kind: "taxi", seats: 4, meter: { flag: 3, flagKm: 1, km: 1.25, wait: 0.283, night: 1.5 }, fee: 2, conf: "med", src: 5,
              note: "Official KL taxi tariff + RM2 booking. +RM12 from KLIA airport." }
          ]
        },
        {
          id: "taxi", name: "Street taxi", color: "#8A8F98", nolink: true,
          services: [
            { id: "meter", name: "Metered taxi (hail or rank)", kind: "taxi", seats: 4, meter: { flag: 3, flagKm: 1, km: 1.25, wait: 0.283, night: 1.5 }, fee: 0, conf: "med", src: 5,
              note: "RM3 for the first km, RM1.25/km after, +50% from midnight to 6am" }
          ]
        }
      ],
      extra: [
        { id: "trip", name: "Trip.com rides", store: { term: "Trip.com", match: "Trip.com" } },
        { id: "daxsee", name: "Daxsee", store: { term: "Daxsee", match: "Daxsee|DACSEE" } },
        { id: "eego", name: "Eego", store: { term: "Eego e-hailing", match: "Eego" } },
        { id: "cherry", name: "Cherry Go", store: { term: "Cherry Go", match: "Cherry" } },
        { id: "gomyhire", name: "GoMyHire", store: { term: "GoMyHire", match: "GoMyHire|Gomyhire" } },
        { id: "kumpool", name: "Kumpool (vans)", store: { term: "Kumpool", match: "Kumpool" } }
      ],
      notes: [
        "Tolls are added at the end of the trip by most apps (Bolt includes them upfront).",
        "Fares from KLIA / KLIA2 airport often use fixed airport prices instead of these formulas.",
        "Peak hours used here: weekdays 7-9am and 5-8pm."
      ],
      sources: [
        { t: "Grab: fare structure change, Klang Valley", u: "https://www.grab.com/my/towards-a-better-peak-hour-driving-experience-kv/" },
        { t: "The Star: Grab 25 sen/km, 43 sen/min, RM2 base, RM5 minimum", u: "https://www.thestar.com.my/tech/tech-news/2023/01/16/grab-updates-fee-structure-rides-during-peak-hours-to-cost-more" },
        { t: "Lowyat: Bolt includes tolls in fares", u: "https://www.lowyat.net/2025/350802/bolt-tolls-ride-fares/" },
        { t: "Paul Tan: AirAsia Ride about RM1 per km", u: "https://paultan.org/2021/08/25/airasia-ride-launched-in-malaysia-to-fight-grab/" },
        { t: "Malaysia4U: Maxim review 2025-26", u: "https://malaysia4u.com/review/maxim" },
        { t: "Taxi-Calculator: official Kuala Lumpur taxi tariff", u: "https://www.taxi-calculator.com/taxi-rate-kuala-lumpur/441" },
        { t: "SAYS: licensed e-hailing companies (APAD list)", u: "https://says.com/my/berita/apad-umum-28-senarai-rasmi-syarikat-e-hailing-berlesen-yang-kini-aktif-hingga-2027" }
      ]
    },

    /* ------------------------------------------------------------------ */
    SG: {
      name: "Singapore", currency: "SGD", symbol: "S$", step: 0.1, region: "sg",
      tz: "Asia/Singapore", center: [1.3521, 103.8198],
      weekend: [0, 6], peaks: [[7, 9.5], [17.5, 20]], night: [0, 6],
      traffic: { off: 1.2, peak: 1.45, night: 1.0 },
      ref: "grab/justgrab",
      cities: [{ id: "sg", name: "Singapore", lat: 1.35, lng: 103.82, r: 40 }],
      apps: [
        {
          id: "grab", name: "Grab", color: "#00B14F", link: "grab",
          store: { term: "Grab superapp", match: "^Grab" }, play: "com.grabtaxi.passenger",
          services: [
            { id: "justgrab", name: "JustGrab", kind: "eco", seats: 4, base: 2.5, km: 0.5, min: 0.16, minFare: 6, fee: 1.2, dyn: 1.25, surgeMax: 1.8, conf: "med", src: 0,
              note: "Includes Grab's S$1.20 platform fee (from 1 Jan 2026)" },
            { id: "standard", name: "GrabCar Standard", kind: "eco", seats: 4, like: "grab/justgrab", factor: 1.05, conf: "low" },
            { id: "car6", name: "GrabCar 6", kind: "xl", seats: 6, like: "grab/justgrab", factor: 1.5, conf: "low" },
            { id: "premium", name: "GrabCar Premium", kind: "premium", seats: 4, like: "grab/justgrab", factor: 1.6, conf: "low" }
          ]
        },
        {
          id: "gojek", name: "Gojek", color: "#00AA13", link: "gojek",
          store: { term: "Gojek", match: "^Gojek" }, play: "com.gojek.app",
          services: [
            { id: "gocar", name: "GoCar", kind: "eco", seats: 4, base: 2.7, km: 0.7, min: 0.1, minFare: 6, fee: 1.6, dyn: 1.15, surgeMax: 1.7, conf: "low", src: 2,
              note: "Includes Gojek's S$1.50-1.70 platform fee (Feb 2026)" },
            { id: "gocarxl", name: "GoCar XL", kind: "xl", seats: 6, like: "gojek/gocar", factor: 1.45, conf: "low" }
          ]
        },
        {
          id: "tada", name: "TADA", color: "#00C3FF",
          store: { term: "TADA ride hailing", match: "^TADA" },
          services: [
            { id: "tada", name: "TADA Economy", kind: "eco", seats: 4, base: 2.5, km: 0.55, min: 0.15, minFare: 6, feeTiers: [[18, 0.9], [1e9, 1.2]], dyn: 1.15, surgeMax: 1.7, conf: "low", src: 1,
              note: "No-commission platform; fee S$0.90, or S$1.20 above S$18" }
          ]
        },
        {
          id: "ryde", name: "Ryde", color: "#FFD400",
          store: { term: "Ryde Singapore", match: "^Ryde" },
          services: [
            { id: "rydex", name: "RydeX", kind: "eco", seats: 4, base: 2.8, km: 0.6, min: 0.15, minFare: 6, feeTiers: [[18, 1.25], [1e9, 1.47]], dyn: 1.15, surgeMax: 1.7, conf: "low", src: 1,
              note: "Platform fee S$1.25 (S$1.47 above S$18) from Feb 2026" },
            { id: "xl", name: "RydeXL", kind: "xl", seats: 6, like: "ryde/rydex", factor: 1.45, conf: "low" }
          ]
        },
        {
          id: "zig", name: "CDG Zig", color: "#1A73E8",
          store: { term: "CDG Zig", match: "Zig|ComfortDelGro" }, play: "com.codigo.comfort",
          services: [
            { id: "taxi", name: "Comfort / CityCab taxi (meter)", kind: "taxi", seats: 4,
              meter: { flag: 4.8, flagKm: 1, km: [[10, 0.675], [1e9, 0.771]], wait: 0.36, night: 1.5, peak: 1.25,
                       peaks: [[6, 9.5, "weekday"], [18, 24, "all"]] },
              fee: 3.5, feePeak: 4.5, conf: "med", src: 3,
              note: "Meter S$0.27 per 400 m; +25% peak, +50% after midnight; booking + platform fee added" },
            { id: "ride", name: "ComfortRIDE (fixed price)", kind: "eco", seats: 4, base: 2.8, km: 0.55, min: 0.12, minFare: 6, fee: 1.3, dyn: 1.1, surgeMax: 1.6, conf: "low", src: 4 }
          ]
        }
      ],
      extra: [
        { id: "geolah", name: "Geolah", store: { term: "Geolah", match: "Geolah" } },
        { id: "transcab", name: "Trans-cab", store: { term: "Trans-cab", match: "Trans" } },
        { id: "strides", name: "Strides Premier", store: { term: "Strides Premier", match: "Strides" } },
        { id: "prime", name: "Prime Taxi", store: { term: "Prime Taxi Singapore", match: "Prime" } }
      ],
      notes: [
        "Private-hire prices in Singapore move with demand all day, so calibrating with one real price helps a lot.",
        "ERP road charges may be added on top.",
        "Peak hours used here: weekdays 7-9:30am and 5:30-8pm."
      ],
      sources: [
        { t: "Independent SG: Grab S$1.20, Gojek S$1.50-1.70, Ryde S$1.25/1.47 platform fees (2026)", u: "https://theindependent.sg/?p=720981" },
        { t: "Dollars and Sense: platform fees under the Platform Workers Act", u: "https://dollarsandsense.sg/business/platform-workers-act-why-your-rides-and-deliveries-are-going-to-cost-more/" },
        { t: "MoneySmart: GoCar base fare and per-km rate", u: "https://blog.moneysmart.sg/transportation/gojek-grab-comfort-taxi-singapore" },
        { t: "Trip.com: Singapore taxi flag-down and distance rates", u: "https://ca.trip.com/guide/transport/singapore-taxi.html" },
        { t: "MoneySmart: ComfortRIDE and taxi booking fees", u: "https://blog.moneysmart.sg/transportation/taxi-singapore-fares-peak-hour/" },
        { t: "PTC: licensed ride-hail operators", u: "https://www.ptc.gov.sg/fares/point-to-point-transport-fares/" }
      ]
    },

    /* ------------------------------------------------------------------ */
    AU: {
      name: "Australia", currency: "AUD", symbol: "A$", step: 0.5, region: "au",
      tz: "Australia/Sydney", center: [-33.8688, 151.2093],
      weekend: [0, 6], peaks: [[7, 9.5], [16.5, 19]], night: [22, 6],
      traffic: { off: 1.2, peak: 1.5, night: 1.0 },
      ref: "uber/x",
      tzByCity: { per: "Australia/Perth", adl: "Australia/Adelaide", bne: "Australia/Brisbane", gc: "Australia/Brisbane" },
      cities: [
        { id: "syd", name: "Sydney", lat: -33.87, lng: 151.0, r: 70 },
        { id: "mel", name: "Melbourne", lat: -37.81, lng: 145.0, r: 60 },
        { id: "bne", name: "Brisbane", lat: -27.47, lng: 153.03, r: 60 },
        { id: "per", name: "Perth", lat: -31.95, lng: 115.86, r: 60 },
        { id: "adl", name: "Adelaide", lat: -34.93, lng: 138.6, r: 45 },
        { id: "cbr", name: "Canberra", lat: -35.28, lng: 149.13, r: 35 },
        { id: "gc", name: "Gold Coast", lat: -28.02, lng: 153.4, r: 35 }
      ],
      apps: [
        {
          id: "uber", name: "Uber", color: "#000000", link: "uber",
          store: { term: "Uber Request a ride", match: "^Uber" }, play: "com.ubercab",
          services: [
            { id: "x", name: "UberX", kind: "eco", seats: 4, base: 2.25, km: 1.4, min: 0.42, minFare: 10, fee: 0.55, surgeMax: 1.8, conf: "med", src: 0,
              cities: {
                syd: { base: 2.5, km: 1.85, min: 0.5, minFare: 11, fee: 1.55 },
                mel: { base: 2.25, km: 1.45, min: 0.45, minFare: 11.5, fee: 1.71 },
                adl: { km: 1.45, minFare: 10 }
              },
              note: "Booking fee + state levy included where known (NSW $1, VIC $1.16)" },
            { id: "comfort", name: "Uber Comfort", kind: "comfort", seats: 4, like: "uber/x", factor: 1.25, conf: "low" },
            { id: "xl", name: "UberXL", kind: "xl", seats: 6, like: "uber/x", factor: 1.55, conf: "low" },
            { id: "black", name: "Uber Black", kind: "premium", seats: 4, like: "uber/x", factor: 2.1, conf: "low" }
          ]
        },
        {
          id: "didi", name: "DiDi", color: "#FC7B2C",
          store: { term: "DiDi Rider", match: "DiDi" }, play: "com.didiglobal.passenger",
          services: [
            { id: "express", name: "DiDi Express", kind: "eco", seats: 4, like: "uber/x", factor: 0.9, conf: "med", src: 1,
              note: "Published DiDi rates sit roughly 5-15% under UberX" },
            { id: "xl", name: "DiDi XL", kind: "xl", seats: 6, like: "uber/x", factor: 1.4, conf: "low" }
          ]
        },
        {
          id: "bolt", name: "Bolt", color: "#34D186",
          store: { term: "Bolt Request a Ride", match: "^Bolt" }, play: "ee.mtakso.client",
          services: [
            { id: "bolt", name: "Bolt", kind: "eco", seats: 4, like: "uber/x", factor: 0.97, conf: "low", note: "Only in some cities" }
          ]
        },
        {
          id: "indrive", name: "inDrive", color: "#C1F11D",
          store: { term: "inDrive rides", match: "inDrive|inDriver" }, play: "sinet.startup.inDriver",
          services: [
            { id: "car", name: "inDrive (you offer a price)", kind: "eco", seats: 4, like: "uber/x", factor: 0.82, bid: true, conf: "low", note: "Only in some cities" }
          ]
        },
        {
          id: "13cabs", name: "13cabs", color: "#FFCB05",
          store: { term: "13cabs", match: "13cabs" },
          services: [
            { id: "taxi", name: "13cabs taxi (meter)", kind: "taxi", seats: 4, meter: { flag: 3.6, flagKm: 0, km: 2.19, wait: 0.944, night: 1.2 }, fee: 2.7, conf: "low", src: 2,
              note: "Taxi meter + booking fee; night tariff higher" }
          ]
        },
        {
          id: "gocatch", name: "GoCatch", color: "#E6007E",
          store: { term: "GoCatch", match: "GoCatch" },
          services: [
            { id: "taxi", name: "GoCatch taxi", kind: "taxi", seats: 4, like: "13cabs/taxi", factor: 0.97, conf: "low" }
          ]
        }
      ],
      extra: [
        { id: "shebah", name: "Shebah (women drivers)", store: { term: "Shebah", match: "Shebah" } },
        { id: "rydo", name: "Rydo", store: { term: "Rydo", match: "Rydo" } },
        { id: "silver", name: "Silver Service", store: { term: "Silver Service taxi", match: "Silver" } },
        { id: "bw", name: "Black & White Cabs", store: { term: "Black & White Cabs", match: "Black" } }
      ],
      notes: [
        "Ola stopped running in Australia in April 2024, so it isn't listed.",
        "Airport pickups add an airport fee (about $3-5) and tolls are added on top.",
        "Rates change by city - FareScout picks the city from your pickup point."
      ],
      sources: [
        { t: "Living in Australia: Uber costs 2026 (base, per km, minimum fares)", u: "https://newlifeinaus.com.au/how-much-does-uber-cost-in-australia-2026-pricing-guide/" },
        { t: "Living in Australia: DiDi vs Uber rates", u: "https://newlifeinaus.com.au/didi-australia/" },
        { t: "Transport for NSW: booked taxi fare examples", u: "https://www.Transport.Nsw.Gov.Au/system/files/media/documents/2018/p2p-booked-fares-fact-sheet-feb-2018_0.pdf" },
        { t: "Expat Focus: Australia ride-hailing apps (Ola left 2024)", u: "https://www.expatfocus.com/?p=25575" }
      ]
    },

    /* ------------------------------------------------------------------ */
    PK: {
      name: "Pakistan", currency: "PKR", symbol: "Rs", step: 10, region: "pk",
      tz: "Asia/Karachi", center: [24.8607, 67.0011],
      weekend: [0], peaks: [[8, 10], [17, 20]], night: [23, 6],
      traffic: { off: 1.3, peak: 1.7, night: 1.05 },
      ref: "yango/economy",
      cities: [
        { id: "khi", name: "Karachi", lat: 24.9, lng: 67.08, r: 45 },
        { id: "lhr", name: "Lahore", lat: 31.52, lng: 74.35, r: 40 },
        { id: "isb", name: "Islamabad / Rawalpindi", lat: 33.65, lng: 73.06, r: 35, factor: 1.1 },
        { id: "fsd", name: "Faisalabad", lat: 31.42, lng: 73.08, r: 30 },
        { id: "mul", name: "Multan", lat: 30.2, lng: 71.47, r: 25 },
        { id: "pew", name: "Peshawar", lat: 34.01, lng: 71.56, r: 25 }
      ],
      apps: [
        {
          id: "yango", name: "Yango", color: "#FF2A2A",
          store: { term: "Yango rides", match: "^Yango" }, play: "com.yandex.yango",
          services: [
            { id: "economy", name: "Yango Economy", kind: "eco", seats: 4, base: 140, km: 32, min: 6, minFare: 250, fee: 0, surgeMax: 1.8, conf: "low", src: 0,
              note: "Rough 2026 estimate after fuel-price fare rises - calibrate once" },
            { id: "comfort", name: "Yango Comfort", kind: "comfort", seats: 4, like: "yango/economy", factor: 1.35, conf: "low" }
          ]
        },
        {
          id: "indrive", name: "inDrive", color: "#C1F11D",
          store: { term: "inDrive rides", match: "inDrive|inDriver" }, play: "sinet.startup.inDriver",
          services: [
            { id: "car", name: "inDrive Car (you offer)", kind: "eco", seats: 4, like: "yango/economy", factor: 0.85, bid: true, conf: "low" },
            { id: "moto", name: "inDrive Moto (you offer)", kind: "bike", seats: 1, like: "bykea/bike", factor: 0.9, bid: true, conf: "low" }
          ]
        },
        {
          id: "bykea", name: "Bykea", color: "#00A651",
          store: { term: "Bykea", match: "Bykea" },
          services: [
            { id: "bike", name: "Bykea Bike", kind: "bike", seats: 1, base: 50, km: 15, min: 1.5, minFare: 100, fee: 0, surgeMax: 1.5, conf: "low" },
            { id: "rickshaw", name: "Bykea Rickshaw", kind: "rickshaw", seats: 3, base: 80, km: 22, min: 3, minFare: 150, fee: 0, surgeMax: 1.5, conf: "low" },
            { id: "car", name: "Bykea Car", kind: "eco", seats: 4, like: "yango/economy", factor: 0.95, conf: "low" }
          ]
        }
      ],
      extra: [],
      notes: [
        "Careem ended ride-hailing in Pakistan in July 2025 and Uber left earlier, so neither is listed.",
        "Fares jumped in 2026 with petrol prices - one real price from you makes these much better.",
        "Islamabad / Rawalpindi trips are priced about 10% higher (longer trips)."
      ],
      sources: [
        { t: "Dawn: Yango fares up 20% (Karachi, Lahore) and 35% (Islamabad) in 2026", u: "https://www.dawn.com/news/1999091" },
        { t: "Express Tribune: Careem ends ride-hailing in Pakistan (July 2025)", u: "https://tribune.com.pk/story/2560627/riding-on-empty" },
        { t: "Dawn: inDrive claims ~60% of Pakistan's market", u: "https://www.dawn.com/news/1969452" }
      ]
    },

    /* ------------------------------------------------------------------ */
    SA: {
      name: "Saudi Arabia", currency: "SAR", symbol: "SAR ", step: 0.5, region: "sa",
      tz: "Asia/Riyadh", center: [24.7136, 46.6753],
      weekend: [5, 6], peaks: [[7, 9], [16, 20]], night: [0, 5],
      traffic: { off: 1.2, peak: 1.55, night: 1.0 },
      ref: "uber/x",
      cities: [
        { id: "ruh", name: "Riyadh", lat: 24.71, lng: 46.68, r: 60 },
        { id: "jed", name: "Jeddah", lat: 21.54, lng: 39.17, r: 50 },
        { id: "mak", name: "Makkah", lat: 21.42, lng: 39.83, r: 30 },
        { id: "med", name: "Madinah", lat: 24.47, lng: 39.61, r: 30 },
        { id: "dmm", name: "Dammam / Khobar", lat: 26.35, lng: 50.1, r: 45 }
      ],
      apps: [
        {
          id: "uber", name: "Uber", color: "#000000", link: "uber",
          store: { term: "Uber Request a ride", match: "^Uber" }, play: "com.ubercab",
          services: [
            { id: "saver", name: "UberX Saver", kind: "saver", seats: 4, base: 5.55, km: 1.25, min: 0.32, minFare: 11.5, fee: 0, conf: "med", src: 0 },
            { id: "x", name: "UberX", kind: "eco", seats: 4, base: 6.1, km: 1.4, min: 0.37, minFare: 12.5, fee: 0, conf: "med", src: 0,
              note: "Uber's published 'recommended' Riyadh rates" },
            { id: "comfort", name: "Uber Comfort", kind: "comfort", seats: 4, base: 8, km: 1.82, min: 0.45, minFare: 17, fee: 0, conf: "med", src: 0 },
            { id: "xl", name: "UberXL", kind: "xl", seats: 6, base: 10, km: 1.63, min: 0.5, minFare: 20, fee: 0, conf: "med", src: 0 },
            { id: "black", name: "Uber Black", kind: "premium", seats: 4, base: 12.5, km: 2.1, min: 1.05, minFare: 27.5, fee: 0, conf: "med", src: 0 }
          ]
        },
        {
          id: "careem", name: "Careem", color: "#37B44E", link: "careem",
          store: { term: "Careem", match: "^Careem" }, play: "com.careem.acma",
          services: [
            { id: "go", name: "Careem GO", kind: "eco", seats: 4, like: "uber/x", factor: 1.0, conf: "low", src: 1 },
            { id: "max", name: "Careem MAX (6 seats)", kind: "xl", seats: 6, like: "uber/x", factor: 1.55, conf: "low" }
          ]
        },
        {
          id: "bolt", name: "Bolt", color: "#34D186",
          store: { term: "Bolt Request a Ride", match: "^Bolt" }, play: "ee.mtakso.client",
          services: [{ id: "bolt", name: "Bolt", kind: "eco", seats: 4, like: "uber/x", factor: 0.9, conf: "low" }]
        },
        {
          id: "jeeny", name: "Jeeny", color: "#7B2CBF",
          store: { term: "Jeeny", match: "Jeeny" },
          services: [{ id: "car", name: "Jeeny", kind: "eco", seats: 4, like: "uber/x", factor: 0.85, conf: "low", note: "Often the cheapest; usually needs a Saudi phone number" }]
        },
        {
          id: "kaiian", name: "Kaiian", color: "#F7941D",
          store: { term: "Kaiian", match: "Kaiian|Kayan" },
          services: [{ id: "car", name: "Kaiian", kind: "eco", seats: 4, like: "uber/x", factor: 0.85, conf: "low" }]
        },
        {
          id: "indrive", name: "inDrive", color: "#C1F11D",
          store: { term: "inDrive rides", match: "inDrive|inDriver" }, play: "sinet.startup.inDriver",
          services: [{ id: "car", name: "inDrive (you offer a price)", kind: "eco", seats: 4, like: "uber/x", factor: 0.8, bid: true, conf: "low" }]
        }
      ],
      extra: [
        { id: "ego", name: "Ego", store: { term: "Ego ride Saudi", match: "Ego|EGO" } },
        { id: "kddad", name: "KDDAD", store: { term: "KDDAD", match: "KDDAD|Kddad" } }
      ],
      notes: [
        "Riyadh airport (KKIA) taxis use a fixed fare of about SAR 100 to the city centre.",
        "Weekend days used here: Friday and Saturday."
      ],
      sources: [
        { t: "Uber KSA: recommended fares (UberX, Saver, Comfort, XL, Black)", u: "https://www.uber.com/en-SA/blog/changes-to-recommended-fares-on-uber-in-ksa-2023" },
        { t: "House of Saud: Uber and Careem in Saudi Arabia", u: "https://houseofsaud.com/saudi-uber-careem/" },
        { t: "Expat Focus: Saudi ride-hailing apps", u: "https://www.expatfocus.com/saudi-arabia/guide/saudi-arabia-taxis-and-ride-hailing-services" }
      ]
    },

    /* ------------------------------------------------------------------ */
    AE: {
      name: "United Arab Emirates", currency: "AED", symbol: "AED ", step: 0.5, region: "ae",
      tz: "Asia/Dubai", center: [25.2048, 55.2708],
      weekend: [0, 6], peaks: [[7, 10], [16, 20]], night: [22, 6],
      traffic: { off: 1.2, peak: 1.6, night: 1.0 },
      ref: "careem/hala",
      cities: [
        { id: "dxb", name: "Dubai", lat: 25.15, lng: 55.25, r: 45 },
        { id: "shj", name: "Sharjah", lat: 25.33, lng: 55.42, r: 20, factor: 0.9 },
        { id: "auh", name: "Abu Dhabi", lat: 24.45, lng: 54.38, r: 50, factor: 0.92 }
      ],
      apps: [
        {
          id: "careem", name: "Careem", color: "#37B44E", link: "careem",
          store: { term: "Careem", match: "^Careem" }, play: "com.careem.acma",
          services: [
            { id: "hala", name: "Hala Taxi (RTA meter)", kind: "taxi", seats: 4, meter: { flag: 5, flagKm: 0, km: 2.2, wait: 0.5, night: 1.1 }, minFare: 13, fee: 4, feePeak: 7.5, conf: "med", src: 0,
              note: "App-booked RTA taxi: AED 13 minimum + booking surcharge (higher at peak)" },
            { id: "economy", name: "Careem Economy (private car)", kind: "eco", seats: 4, meter: { flag: 7, flagKm: 0, km: 2.35, wait: 0.77 }, minFare: 19, fee: 0, surgeMax: 1.8, conf: "med", src: 1 },
            { id: "max", name: "Careem MAX", kind: "xl", seats: 6, meter: { flag: 8, flagKm: 0, km: 2.7, wait: 1.0 }, minFare: 26, fee: 0, surgeMax: 1.8, conf: "med", src: 1 }
          ]
        },
        {
          id: "uber", name: "Uber", color: "#000000", link: "uber",
          store: { term: "Uber Request a ride", match: "^Uber" }, play: "com.ubercab",
          services: [
            { id: "taxi", name: "Uber Taxi (RTA)", kind: "taxi", seats: 4, like: "careem/hala", factor: 1.0, conf: "low" },
            { id: "comfort", name: "Uber Comfort", kind: "comfort", seats: 4, like: "careem/economy", factor: 1.05, conf: "low" },
            { id: "xl", name: "UberXL", kind: "xl", seats: 6, like: "careem/max", factor: 1.05, conf: "low" }
          ]
        },
        {
          id: "bolt", name: "Bolt", color: "#34D186",
          store: { term: "Bolt Request a Ride", match: "^Bolt" }, play: "ee.mtakso.client",
          services: [
            { id: "taxi", name: "Bolt Taxi (RTA)", kind: "taxi", seats: 4, like: "careem/hala", factor: 1.0, conf: "low" },
            { id: "comfort", name: "Bolt Comfort", kind: "comfort", seats: 4, like: "careem/economy", factor: 0.95, conf: "low" }
          ]
        },
        {
          id: "yango", name: "Yango", color: "#FF2A2A",
          store: { term: "Yango rides", match: "^Yango" }, play: "com.yandex.yango",
          services: [
            { id: "taxi", name: "Yango Taxi (RTA)", kind: "taxi", seats: 4, like: "careem/hala", factor: 1.0, conf: "low" },
            { id: "comfort", name: "Yango Comfort", kind: "comfort", seats: 4, like: "careem/economy", factor: 0.95, conf: "low" }
          ]
        },
        {
          id: "zed", name: "ZED", color: "#111827",
          store: { term: "ZED Dubai taxi", match: "ZED|Zed" },
          services: [{ id: "taxi", name: "ZED Taxi (RTA)", kind: "taxi", seats: 4, like: "careem/hala", factor: 1.0, conf: "low" }]
        },
        {
          id: "dtc", name: "DTC Smart App", color: "#B8860B",
          store: { term: "DTC Dubai Taxi", match: "DTC|Dubai Taxi" },
          services: [{ id: "taxi", name: "Dubai Taxi (RTA)", kind: "taxi", seats: 4, like: "careem/hala", factor: 1.0, conf: "low" }]
        },
        {
          id: "street", name: "Street taxi", color: "#8A8F98", nolink: true,
          services: [{ id: "meter", name: "Hail an RTA taxi", kind: "taxi", seats: 4, meter: { flag: 5, flagKm: 0, km: 2.2, wait: 0.5, night: 1.1 }, minFare: 12, fee: 0, conf: "med", src: 0,
            note: "Street hail: AED 12 minimum, no booking surcharge" }]
        }
      ],
      extra: [
        { id: "shail", name: "S'hail (RTA)", store: { term: "S'hail RTA", match: "hail" } },
        { id: "indrive", name: "inDrive", store: { term: "inDrive rides", match: "inDrive|inDriver" } }
      ],
      notes: [
        "Salik road tolls (AED 4 per gate) are added on top.",
        "Airport pickups start at AED 25.",
        "Sharjah and Abu Dhabi trips are priced a little lower than Dubai."
      ],
      sources: [
        { t: "UAE Expert Hub: Dubai app-booked taxi fares after Nov 2025", u: "https://www.uaeexperthub.com/best-taxi-apps-dubai/" },
        { t: "dubizzle: Careem Economy / MAX and Hala rates", u: "https://www.dubizzle.com/blog/cars/careem-vs-uber-vs-dubai-taxi/" },
        { t: "Gulf News: RTA dynamic fares for app bookings", u: "https://gulfnews.com/uae/transport/rta-revises-dubai-taxi-fares-whats-changing-for-app-users-all-you-must-know-1.500335199" }
      ]
    }
  }
};
