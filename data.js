/* 국가(ISO 3166-1 alpha-2) → 통화(ISO 4217) 매핑 */
window.FX_DATA = (function () {
  const raw = `AD EUR,AE AED,AF AFN,AG XCD,AI XCD,AL ALL,AM AMD,AO AOA,AR ARS,AS USD,AT EUR,AU AUD,AW AWG,AX EUR,AZ AZN,
BA BAM,BB BBD,BD BDT,BE EUR,BF XOF,BG EUR,BH BHD,BI BIF,BJ XOF,BL EUR,BM BMD,BN BND,BO BOB,BQ USD,BR BRL,BS BSD,BT BTN,BW BWP,BY BYN,BZ BZD,
CA CAD,CC AUD,CD CDF,CF XAF,CG XAF,CH CHF,CI XOF,CK NZD,CL CLP,CM XAF,CN CNY,CO COP,CR CRC,CU CUP,CV CVE,CW XCG,CX AUD,CY EUR,CZ CZK,
DE EUR,DJ DJF,DK DKK,DM XCD,DO DOP,DZ DZD,EC USD,EE EUR,EG EGP,EH MAD,ER ERN,ES EUR,ET ETB,FI EUR,FJ FJD,FK FKP,FM USD,FO DKK,FR EUR,
GA XAF,GB GBP,GD XCD,GE GEL,GF EUR,GG GBP,GH GHS,GI GIP,GL DKK,GM GMD,GN GNF,GP EUR,GQ XAF,GR EUR,GT GTQ,GU USD,GW XOF,GY GYD,
HK HKD,HN HNL,HR EUR,HT HTG,HU HUF,ID IDR,IE EUR,IL ILS,IM GBP,IN INR,IO USD,IQ IQD,IR IRR,IS ISK,IT EUR,JE GBP,JM JMD,JO JOD,JP JPY,
KE KES,KG KGS,KH KHR,KI AUD,KM KMF,KN XCD,KP KPW,KR KRW,KW KWD,KY KYD,KZ KZT,LA LAK,LB LBP,LC XCD,LI CHF,LK LKR,LR LRD,LS LSL,LT EUR,LU EUR,LV EUR,LY LYD,
MA MAD,MC EUR,MD MDL,ME EUR,MF EUR,MG MGA,MH USD,MK MKD,ML XOF,MM MMK,MN MNT,MO MOP,MP USD,MQ EUR,MR MRU,MS XCD,MT EUR,MU MUR,MV MVR,MW MWK,MX MXN,MY MYR,MZ MZN,
NA NAD,NC XPF,NE XOF,NF AUD,NG NGN,NI NIO,NL EUR,NO NOK,NP NPR,NR AUD,NU NZD,NZ NZD,OM OMR,PA PAB,PE PEN,PF XPF,PG PGK,PH PHP,PK PKR,PL PLN,PM EUR,PN NZD,PR USD,PS ILS,PT EUR,PW USD,PY PYG,
QA QAR,RE EUR,RO RON,RS RSD,RU RUB,RW RWF,SA SAR,SB SBD,SC SCR,SD SDG,SE SEK,SG SGD,SH SHP,SI EUR,SJ NOK,SK EUR,SL SLE,SM EUR,SN XOF,SO SOS,SR SRD,SS SSP,ST STN,SV USD,SX XCG,SY SYP,SZ SZL,
TC USD,TD XAF,TF EUR,TG XOF,TH THB,TJ TJS,TK NZD,TL USD,TM TMT,TN TND,TO TOP,TR TRY,TT TTD,TV AUD,TW TWD,TZ TZS,UA UAH,UG UGX,UM USD,US USD,UY UYU,UZ UZS,
VA EUR,VC XCD,VE VES,VG USD,VI USD,VN VND,VU VUV,WF XPF,WS WST,XK EUR,YE YER,YT EUR,ZA ZAR,ZM ZMW,ZW ZWG`;
  const COUNTRY_CURRENCY = {};
  raw.split(",").forEach((p) => {
    const [cc, cur] = p.trim().split(" ");
    if (cc && cur) COUNTRY_CURRENCY[cc] = cur;
  });

  /* 환율 제공처에 해당 통화가 없을 때 대체 통화 */
  const CURRENCY_FALLBACK = { XCG: ["ANG", "USD"], ZWG: ["ZWL", "USD"], SLE: ["SLL"], PAB: ["USD"], VES: ["USD"], STN: ["STD"], MRU: ["MRO"] };

  /* 통화 대표 국기 (공용 통화) */
  const CURRENCY_FLAG = { EUR: "EU", USD: "US", XCD: "AG", XOF: "SN", XAF: "CM", XPF: "PF", AUD: "AU", NZD: "NZ", GBP: "GB", DKK: "DK", NOK: "NO", CHF: "CH", ILS: "IL", MAD: "MA", ANG: "CW", XCG: "CW", XDR: "", BTC: "" };

  /* GPS 사용이 불가할 때 휴대폰 시간대로 국가 추정 */
  const tzRaw = `Asia/Seoul KR,Asia/Tokyo JP,Asia/Shanghai CN,Asia/Chongqing CN,Asia/Urumqi CN,Asia/Hong_Kong HK,Asia/Macau MO,Asia/Taipei TW,Asia/Bangkok TH,Asia/Ho_Chi_Minh VN,Asia/Saigon VN,
Asia/Singapore SG,Asia/Kuala_Lumpur MY,Asia/Kuching MY,Asia/Jakarta ID,Asia/Makassar ID,Asia/Jayapura ID,Asia/Manila PH,Asia/Phnom_Penh KH,Asia/Vientiane LA,Asia/Yangon MM,Asia/Rangoon MM,
Asia/Kolkata IN,Asia/Calcutta IN,Asia/Kathmandu NP,Asia/Colombo LK,Asia/Dhaka BD,Asia/Karachi PK,Asia/Dubai AE,Asia/Qatar QA,Asia/Riyadh SA,Asia/Kuwait KW,Asia/Bahrain BH,Asia/Muscat OM,
Asia/Tehran IR,Asia/Jerusalem IL,Asia/Tel_Aviv IL,Asia/Amman JO,Asia/Beirut LB,Asia/Baghdad IQ,Asia/Damascus SY,Asia/Kabul AF,Asia/Tashkent UZ,Asia/Samarkand UZ,Asia/Almaty KZ,Asia/Bishkek KG,
Asia/Dushanbe TJ,Asia/Ashgabat TM,Asia/Ulaanbaatar MN,Asia/Tbilisi GE,Asia/Yerevan AM,Asia/Baku AZ,Asia/Brunei BN,Asia/Thimphu BT,Asia/Pyongyang KP,Asia/Dili TL,Asia/Nicosia CY,
Indian/Maldives MV,Indian/Mauritius MU,Indian/Mahe SC,Indian/Antananarivo MG,Indian/Reunion RE,
Europe/London GB,Europe/Dublin IE,Europe/Paris FR,Europe/Berlin DE,Europe/Rome IT,Europe/Madrid ES,Atlantic/Canary ES,Europe/Lisbon PT,Atlantic/Madeira PT,Atlantic/Azores PT,
Europe/Amsterdam NL,Europe/Brussels BE,Europe/Luxembourg LU,Europe/Zurich CH,Europe/Vienna AT,Europe/Prague CZ,Europe/Budapest HU,Europe/Warsaw PL,Europe/Copenhagen DK,Europe/Stockholm SE,
Europe/Oslo NO,Europe/Helsinki FI,Europe/Tallinn EE,Europe/Riga LV,Europe/Vilnius LT,Europe/Athens GR,Europe/Istanbul TR,Asia/Istanbul TR,Europe/Bucharest RO,Europe/Sofia BG,Europe/Belgrade RS,
Europe/Zagreb HR,Europe/Ljubljana SI,Europe/Bratislava SK,Europe/Sarajevo BA,Europe/Podgorica ME,Europe/Skopje MK,Europe/Tirane AL,Europe/Kiev UA,Europe/Kyiv UA,Europe/Moscow RU,
Europe/Minsk BY,Europe/Chisinau MD,Europe/Monaco MC,Europe/Vatican VA,Europe/San_Marino SM,Europe/Malta MT,Europe/Nicosia CY,Atlantic/Reykjavik IS,Europe/Andorra AD,Europe/Gibraltar GI,Europe/Vaduz LI,
Africa/Cairo EG,Africa/Casablanca MA,Africa/Tunis TN,Africa/Algiers DZ,Africa/Tripoli LY,Africa/Khartoum SD,Africa/Johannesburg ZA,Africa/Nairobi KE,Africa/Lagos NG,Africa/Accra GH,
Africa/Addis_Ababa ET,Africa/Dar_es_Salaam TZ,Africa/Kampala UG,Africa/Kigali RW,Africa/Windhoek NA,Africa/Gaborone BW,Africa/Lusaka ZM,Africa/Harare ZW,Africa/Maputo MZ,Africa/Dakar SN,Africa/Abidjan CI,
America/New_York US,America/Chicago US,America/Denver US,America/Phoenix US,America/Los_Angeles US,America/Anchorage US,Pacific/Honolulu US,America/Detroit US,America/Boise US,
America/Toronto CA,America/Vancouver CA,America/Edmonton CA,America/Winnipeg CA,America/Halifax CA,America/St_Johns CA,America/Montreal CA,America/Regina CA,
America/Mexico_City MX,America/Cancun MX,America/Tijuana MX,America/Monterrey MX,America/Guatemala GT,America/Costa_Rica CR,America/Panama PA,America/Havana CU,America/Jamaica JM,
America/Puerto_Rico PR,America/Santo_Domingo DO,America/Bogota CO,America/Lima PE,America/Caracas VE,America/Guayaquil EC,America/La_Paz BO,America/Santiago CL,
America/Argentina/Buenos_Aires AR,America/Buenos_Aires AR,America/Sao_Paulo BR,America/Montevideo UY,America/Asuncion PY,
Pacific/Guam GU,Pacific/Saipan MP,Australia/Sydney AU,Australia/Melbourne AU,Australia/Brisbane AU,Australia/Perth AU,Australia/Adelaide AU,Australia/Darwin AU,Australia/Hobart AU,
Pacific/Auckland NZ,Pacific/Fiji FJ,Pacific/Tahiti PF,Pacific/Noumea NC,Pacific/Palau PW`;
  const TZ_COUNTRY = {};
  tzRaw.split(",").forEach((p) => {
    const [tz, cc] = p.trim().split(" ");
    if (tz && cc) TZ_COUNTRY[tz] = cc;
  });

  return { COUNTRY_CURRENCY, CURRENCY_FALLBACK, CURRENCY_FLAG, TZ_COUNTRY };
})();
