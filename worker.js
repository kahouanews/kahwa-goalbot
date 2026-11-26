// Kahwa sports — GoalBot (Bluesky) -> Arabic -> Make webhook -> Facebook Page
// Cron: every minute. Needs: KV binding "STATE", vars MAKE_WEBHOOK, ENABLED ("true" to post), DAILY_CAP.
const ACTORS = [
  "epl.goalbot.dev", "laliga.goalbot.dev", "seriea.goalbot.dev",
  "bundesliga.goalbot.dev", "ligue1.goalbot.dev", "ucl.goalbot.dev",
  "algeria.goalbot.dev", "caf.goalbot.dev", // Saudi league removed by user 2026-10-25
  "saudi-pro-league.goalbot.dev", // RE-ADDED 2026-11-20 (Momo: Saudi kickoffs must become automatic — the actor posts ⚽ KICKOFF in the feed format run__0 already handles; goals/FTs stay FotMob-first, deduped by the shared ev:/minute claims; first tick posts nothing by design — it only sets the high-water mark)
  "brasil.goalbot.dev", // Brazil Série A added 2026-11-20 (Momo: only high-viewership matches)
  // national teams (user, 2026-10-25): men only via BIG filter (women teams end in " W")
  "uefa.goalbot.dev", "conmebol.goalbot.dev", "afc.goalbot.dev", "concacaf.goalbot.dev", "worldcup.goalbot.dev",
];
const GOALS_ONLY = true; // user wants goals + kickoff + full time only (2026-10-25)
const env_kickoff = true; // kickoffs off to save the daily cap
const MAX_AGE_MS = 30 * 60 * 1000; // ignore events older than 30 min (raised 2026-11-14 from 15: busy-day ticks reach late actors after 15 min; dedupe still blocks re-posts)
const GOAL_LATE_SLA_MIN = 5; // (2026-11-24, Felix 52'): a goal posting more than 5 min after its minute is LATE — a defect even when it posts. Logged as goal_late_post on both paths; the SLA is a reporting line, never a reason to drop a real goal.
async function zernioCapped(env) { // v91: true when Zernio hit its DAILY cap (zday) — the AP overflow must fire on the daily cap, not only the monthly cap (v88/v89: Zernio capped at 95/day while the monthly count was < 480, so AP never fired and every post died in the chain)
  try { const day = "zday:" + new Date().toISOString().slice(0, 10); const n = parseInt((await env.STATE.get(day)) || "0"); return n >= parseInt(env.ZERNIO_DAILY || "95"); } catch { return false; }
}
const FO_GRACE_MS = 5 * 60 * 1000; // shadow failover: wait 5 min after an event before presuming the live worker dead
const FO_MAX_PENDING = 20; // cap on the pending-event store

const TEAMS = {
  "Real Madrid": "ريال مدريد", "Barcelona": "برشلونة", "Atlético Madrid": "أتلتيكو مدريد",
  "Athletic Club": "أتلتيك بلباو", "Real Sociedad": "ريال سوسيداد", "Sevilla": "إشبيلية",
  "Real Betis": "ريال بيتيس", "Villarreal": "فياريال", "Valencia": "فالنسيا", "Celta Vigo": "سيلتا فيغو",
  "Getafe": "خيتافي", "Levante": "ليفانتي", "Osasuna": "أوساسونا", "Girona": "جيرونا",
  "Manchester City": "مانشستر سيتي", "Man City": "مانشستر سيتي", "Manchester United": "مانشستر يونايتد",
  "Man United": "مانشستر يونايتد", "Liverpool": "ليفربول", "Arsenal": "أرسنال", "Chelsea": "تشيلسي",
  "Tottenham": "توتنهام", "Newcastle": "نيوكاسل", "Aston Villa": "أستون فيلا", "West Ham": "وست هام",
  "Everton": "إيفرتون", "Brighton": "برايتون", "Crystal Palace": "كريستال بالاس", "Fulham": "فولهام",
  "Bournemouth": "بورنموث", "Brentford": "برينتفورد", "Wolves": "وولفرهامبتون", "Nottingham Forest": "نوتنغهام فورست",
  "Sunderland": "سندرلاند", "Leeds": "ليدز يونايتد", "Burnley": "بيرنلي",
  "Juventus": "يوفنتوس", "Inter": "إنتر ميلان", "AC Milan": "ميلان", "Napoli": "نابولي", "Roma": "روما",
  "Lazio": "لاتسيو", "Atalanta": "أتالانتا", "Fiorentina": "فيورنتينا", "Bologna": "بولونيا",
  "Bayern München": "بايرن ميونخ", "Bayern Munich": "بايرن ميونخ", "Borussia Dortmund": "بوروسيا دورتموند",
  "Bayer Leverkusen": "باير ليفركوزن", "RB Leipzig": "لايبزيغ", "Eintracht Frankfurt": "آينتراخت فرانكفورت",
  "Paris Saint-Germain": "باريس سان جيرمان", "PSG": "باريس سان جيرمان", "Marseille": "مارسيليا",
  "Lyon": "ليون", "Monaco": "موناكو", "Lille": "ليل", "Nice": "نيس", "Lens": "لانس",
  "Al Hilal": "الهلال", "Al-Hilal Saudi FC": "الهلال", "Al-Nassr": "النصر", "Al-Ittihad FC": "الاتحاد",
  "Al-Ahli Jeddah": "الأهلي", "Atletico Madrid": "أتلتيكو مدريد", "AS Roma": "روما", "Algeria": "الجزائر", "Al Nassr": "النصر", "Al Ittihad": "الاتحاد", "Al Ahli": "الأهلي",
  "Al Ahli Tripoli": "أهلي طرابلس", "Al Ittihad Tripoli": "اتحاد طرابلس", "Qarabag": "قره باغ", "Qarabağ": "قره باغ", "Qarabag FK": "قره باغ", "JS El Biar": "شبيبة الأبيار", "ASO Chlef": "جمعية الشلف", "PSV Eindhoven": "بي إس في آيندهوفن", "PSV": "بي إس في آيندهوفن", "ES Sétif": "وفاق سطيف", "CR Témouchent": "شباب عين تموشنت", "ES Ben Aknoun": "نجم بن عكنون", "MB Rouissat": "مستقبل الرويسات", "Olympique Akbou": "أولمبي أقبو", "US Biskra": "اتحاد بسكرة", "USM Khenchela": "اتحاد خنشلة", "NC Magra": "نجم مقرة", "MC El Bayadh": "مولودية البيض",
  "MC Alger": "مولودية الجزائر", "USM Alger": "اتحاد العاصمة", "CR Belouizdad": "شباب بلوزداد",
  "ES Setif": "وفاق سطيف", "JS Kabylie": "شبيبة القبائل", "CS Constantine": "شباب قسنطينة",
  "MC Oran": "مولودية وهران", "JS Saoura": "شبيبة الساورة", "Paradou AC": "نادي بارادو",
  "Témouchent": "عين تموشنت", "Ben Aknoun": "نجم بن عكنون", "ASO Chlef": "جمعية الشلف",
  "MB Rouisset": "مستقبل الرويسات", "NC Magra": "نجم مقرة", "USM Khenchela": "اتحاد خنشلة", "ES Mostaganem": "اتحاد مستغانم",
  "Olympique Akbou": "أولمبي أقبو", "MC El Bayadh": "مولودية البيض", "Benfica": "بنفيكا", "Porto": "بورتو", "Sporting CP": "سبورتينغ لشبونة", "Ajax": "أياكس",
  "Celtic": "سلتيك", "Galatasaray": "غلطة سراي", "Fenerbahçe": "فنربخشة",
  "Algeria": "الجزائر", "Morocco": "المغرب", "Tunisia": "تونس", "Egypt": "مصر", "Senegal": "السنغال", "Nigeria": "نيجيريا", "Ivory Coast": "كوت ديفوار", "Cameroon": "الكاميرون", "Ghana": "غانا",
  "Liechtenstein": "ليختنشتاين", "Luxembourg": "لوكسمبورغ", "Kazakhstan": "كازاخستان", "Lithuania": "ليتوانيا", "Andorra": "أندورا", "San Marino": "سان مارينو", "Malta": "مالطا", "Faroe Islands": "جزر فارو", "Faroe": "جزر فارو", "Gibraltar": "جبل طارق", "Moldova": "مولدوفا", "Cyprus": "قبرص", "Armenia": "أرمينيا", "Azerbaijan": "أذربيجان", "Belarus": "بيلاروسيا", "Estonia": "إستونيا", "Latvia": "لاتفيا", "Montenegro": "الجبل الأسود", "North Macedonia": "مقدونيا الشمالية", "Kosovo": "كوسوفو", "Turkiye": "تركيا", "Bulgaria": "بلغاريا", "South Africa": "جنوب إفريقيا", "Mali": "مالي", "Libya": "ليبيا", "Mauritania": "موريتانيا", "Saudi Arabia": "السعودية", "Qatar": "قطر", "Iraq": "العراق", "Jordan": "الأردن", "Japan": "اليابان", "South Korea": "كوريا الجنوبية", "Iran": "إيران", "Australia": "أستراليا", "United Arab Emirates": "الإمارات", "Oman": "عمان", "Palestine": "فلسطين", "Syria": "سوريا", "France": "فرنسا", "Spain": "إسبانيا", "England": "إنجلترا", "Germany": "ألمانيا", "Italy": "إيطاليا", "Portugal": "البرتغال", "Netherlands": "هولندا", "Belgium": "بلجيكا", "Croatia": "كرواتيا", "Switzerland": "سويسرا", "Denmark": "الدنمارك", "Turkey": "تركيا", "Türkiye": "تركيا", "Norway": "النرويج", "Austria": "النمسا", "Poland": "بولندا", "Scotland": "اسكتلندا", "Sweden": "السويد", "Serbia": "صربيا", "Ukraine": "أوكرانيا", "Wales": "ويلز", "Brazil": "البرازيل", "Argentina": "الأرجنتين", "Uruguay": "الأوروغواي", "Colombia": "كولومبيا", "Chile": "تشيلي", "Ecuador": "الإكوادور", "Paraguay": "باراغواي", "Peru": "بيرو", "USA": "الولايات المتحدة", "United States": "الولايات المتحدة", "Mexico": "المكسيك", "Canada": "كندا",
  "Al Ahly": "الأهلي المصري", "Zamalek": "الزمالك", "Esperance": "الترجي", "Wydad": "الوداد", "Raja": "الرجاء",
};
// Only popular clubs: a match is posted only if one side is in this list (user, 2026-10-25)
const BIG = new Set([
  "Manchester City","Man City","Manchester United","Man United","Liverpool","Arsenal","Chelsea","Tottenham","Newcastle",
  "Real Madrid","Barcelona","Atletico Madrid","Atlético Madrid",
  "Inter","AC Milan","Juventus","Napoli","AS Roma","Roma",
  "Bayern München","Bayern Munich","Borussia Dortmund",
  "Paris Saint-Germain","Paris Saint Germain","PSG","Marseille",
  "Al-Hilal Saudi FC","Al Hilal","Al-Hilal","Al-Nassr","Al Nassr","Al-Ittihad FC","Al Ittihad","Al-Ahli Jeddah","Al Ahli","Al Ahli SFC","Al-Qadsiah","Al Qadsiah","Al Qadisiyah","NEOM","Neom SC","Neom", // 2026-11-24: Qadsiah was in SAU_BIG4 (Momo Q10, 21 Nov) but not in BIG — same latent mismatch as Botafogo. NEOM added 2026-11-24 (radical fix, audit 24 Nov: 8th debut season, 5th/6th now — same riser profile as Qadsiah)
  "Flamengo","Corinthians","Santos","Palmeiras","São Paulo","Sao Paulo","Vasco da Gama","Vasco Da Gama","Grêmio","Gremio","Atlético Mineiro","Atletico Mineiro","Atlético-MG","Atletico-MG","Botafogo","Cruzeiro","Fluminense", // 2026-11-24 (Botafogo incident): a league-list club MUST also be in BIG, or the general small-match gate + popular() disagree with the league gate. Cruzeiro/Fluminense added 2026-11-24 (radical fix, audit 24 Nov: 3rd/4th, 11.1M/10M followers)
  "River Plate","Club Atlético River Plate","Boca Juniors","Club Atlético Boca Juniors","Racing Club","Racing Club de Avellaneda","Independiente","Club Atlético Independiente","San Lorenzo","San Lorenzo de Almagro","Estudiantes de La Plata","Estudiantes La Plata","Rosario Central","Club Atlético Rosario Central","Talleres","Club Atlético Talleres","Talleres de Córdoba",
  "Aston Villa","Sporting CP","Sporting Lisbon","Sporting","Porto","FC Porto","PSV Eindhoven","PSV","Feyenoord","Feyenoord Rotterdam","Galatasaray","Galatasaray SK","Club Brugge","Real Betis","RB Leipzig","Leipzig", // 2026-11-24 (radical fix): UCL regulars added to POP_TEAMS — must also be in BIG, or popular() disagrees with the lineup gate
  "Benfica","SL Benfica","Celtic","Celtic FC", // 2026-11-26 (Momo, beIN first tier): Benfica + Celtic join the covered set for tonight's UEL ties (Plzen–Benfica 18:45, Torreense–Celtic 21:00); POP_TEAMS gets the same four (24 Nov invariant: a POP club must also be in BIG)
  "MC Alger","USM Alger","CR Belouizdad","JS Kabylie","ES Setif","CS Constantine","MC Oran",
  "Al Ahly","Zamalek","Pyramids","Esperance","Esperance Tunis","Wydad","Wydad Casablanca","Raja","Raja Casablanca","Algeria",
  "Morocco","Tunisia","Egypt","Senegal","Nigeria","Ivory Coast","Cameroon","Ghana","South Africa","Mali","Libya","Mauritania","Saudi Arabia","Qatar","Iraq","Jordan","Japan","South Korea","Iran","Australia","Oman","Palestine","Syria","France","Spain","England","Germany","Italy","Portugal","Netherlands","Belgium","Croatia","Switzerland","Denmark","Turkey","Türkiye","Norway","Austria","Poland","Scotland","Sweden","Serbia","Iceland","Luxembourg","Ukraine","Wales","Brazil","Argentina","Uruguay","Colombia","Chile","Ecuador","Paraguay","Peru","USA","United States","Mexico","Canada","Jamaica","Costa Rica","Panama","Honduras","Haiti",
]);
const NICK = { "Raphael Dias Belloli": "رافينيا", "Vinícius Júnior": "فينيسيوس", "Vinicius Junior": "فينيسيوس", "Vinícius José Paixão de Oliveira Júnior": "فينيسيوس", "Rodrygo Silva de Goes": "رودريغو", "Pedro González López": "بيدري", "Pablo Martín Páez Gavira": "غافي", "Kylian Mbappé Lottin": "مبابي", "Kylian Mbappé": "مبابي", "Lamine Yamal Nasraoui Ebana": "لامين يامال", "Lamine Yamal": "لامين يامال", "Ederson Santana de Moraes": "إيدرسون", "Gabriel Fernando de Jesus": "غابرييل جيسوس", "Gabriel Teodoro Martinelli Silva": "مارتينيلي", "Bruno Guimarães Rodriguez Moura": "برونو غيماريش", "Lucas Tolentino Coelho de Lima": "لوكاس باكيتا", "Casemiro": "كاسيميرو", "Carlos Henrique Casimiro": "كاسيميرو", "Endrick Felipe Moreira de Sousa": "إندريك", "Neymar da Silva Santos Júnior": "نيمار", "Alisson Ramsés Becker": "أليسون", "Marcos Aoás Corrêa": "ماركينيوس", "Gabriel dos Santos Magalhães": "غابرييل", "Savio Moreira de Oliveira": "سافينيو", "Sávio Moreira de Oliveira": "سافينيو", "Rodrigo Hernández Cascante": "رودري", "Francisco Román Alarcón Suárez": "إيسكو", "Jorge Luiz Frello Filho": "جورجينيو", "Riyad Mahrez": "محرز", "Mohamed Salah Hamed Mahrous Ghaly": "محمد صلاح", "Mohamed Salah": "محمد صلاح", "Antony Matheus dos Santos": "أنتوني", "Raphinha": "رافينيا", "Vinicius Jr.": "فينيسيوس", "Rayan": "ريان", "Estêvão": "إستيفاو", "Estevao": "إستيفاو" };
const AR = (x) => x && /[\u0600-\u06FF]/.test(x) && !/[A-Za-z]/.test(x);
// generated 2026-10-27 from English Wikipedia squad lists (TOP clubs + national teams) -> Arabic Wikipedia/Wikidata, plus Arabic-press overrides (work/names)
const PLAYERS_AR = {"Aaron Wan-Bissaka":"آرون وان بيساكا","Abdallah El Said":"عبد الله السعيد","Abde Ezzalzouli":"عبد الصمد الزلزولي","Abdelatif Ramdane":"عبد اللطيف رمضان","Abdelhamid Aït Boudlal":"عبد الحميد آيت بودلال","Abdellah Ouazane":"عبد الله وزان","Abdelmoumen Sifour":"عبد المؤمن سيفور","Abdennour Belhocini":"عبد النور بلحسيني","Abderaouf Benguit":"عبد الرؤوف بن غيث","Abderrahmane Meziane":"عبد الرحمن مزيان","Abdukodir Khusanov":"عبد القادر خوسانوف","Abdulelah Al-Amri":"عبد الإله العمري","Abdulelah Hawsawi":"عبد الإله هوساوي","Abdulkarim Darisi":"عبد الكريم دارسي","Abdullah Al-Hamdan":"عبد الله الحمدان","Abdullah Al-Khaibari":"عبد الله الخيبري","Abdulmalik Al-Jaber":"عبد الملك الجابر","Abdulrahman Ghareeb":"عبد الرحمن غريب","Abner":"أبنر","Achraf Bencharki":"أشرف بن شرقي","Achraf Dari":"أشرف داري","Achraf Hakimi":"أشرف حكيمي","Achref Abada":"أشرف عبادة","Adam Kaied":"آدم كايد","Adem Arous":"آدم عروس","Adem Zorgane":"آدم زرقان","Ademola Lookman":"أديمولا لوكمان","Adil Aouchiche":"عادل عوشيش","Adil Boulbina":"عادل بولبينة","Adrien Rabiot":"أدريان رابيو","Adrien Truffert":"أدريان تروفيرت","Agustín Soria":"أجوستين سوريا","Ahmed Abdel Rahim":"أحمد عبد الرحيم","Ahmed Abou El Fotouh":"أحمد أبو الفتوح","Ahmed Al-Julaydan":"أحمد الجليدان","Ahmed Fatouh":"أحمد أبو الفتوح","Ahmed Khaldi":"أحمد خالدي","Ahmed Nabil Koka":"أحمد نبيل كوكا","Ahmed Reda Tagnaouti":"أحمد رضا التكناوتي","Ahmed Sharahili":"أحمد شراحيلي","Ahmed Sherif":"أحمد شريف","Ahmed Touba":"أحمد توبة","Aimen Bouguerra":"أيمن بوقرة","Akram Afif":"أكرم عفيف","Akram Tawfik":"أكرم توفيق","Alaa Bellaarouch":"علاء بلعروش","Alaa Ghram":"علاء غرام","Aleix García":"ألكس غارسيا","Alejandro Balde":"أليخاندرو بالدي","Alejandro Garnacho":"أليخاندرو غارناتشو","Alejandro Grimaldo":"ألكس غريمالدو","Aleksandar Mitrović":"ألكسندر ميتروفيتش","Alessandro Bastoni":"أليساندرو باستوني","Alessandro Buongiorno":"أليساندرو بونجورنو","Alessandro Longoni":"أليساندرو لونغوني","Alessio Romagnoli":"أليسيو رومانولي","Alex Meret":"أليكس ميريت","Alexander Isak":"ألكسندر إيزاك","Alexander Nübel":"ألكسندر نوبل","Alexander Sørloth":"ألكسندر سورلوث","Alexandre Oukidja":"ألكسندر أوكيدجا","Alexis Guendouz":"أليكسيس قندوز","Alexis Mac Allister":"أليكسيس ماك أليستر","Alexis Saelemaekers":"أليكسيس سايلمايكرز","Ali Al-Bulaihi":"علي البليهي","Ali Azaizeh":"علي العزايزة","Ali Lajami":"علي لاجامي","Ali Maamar":"علي معمر","Ali Maâloul":"علي معلول","Alisson Becker":"أليسون بيكر","Alix Vinicius":"أليكس فينيسيوس","Alphadjo Cissè":"ألفادجو سيسيه","Alphadjo Cissé":"ألفادجو سيسيه","Alphonso Davies":"ألفونسو ديفيز","Altay Bayındır":"ألتاي بايندير","Aly Abeid":"علي اعبيد","Amaar Yasser":"عمار ياسر","Amad Diallo":"أماد ديالو","Amadou Onana":"أمادو أونانا","Amar Dedić":"عمار ديديتش","Amin Cherni":"أمين شرني","Amin Chiakha":"أمين شياخة","Amine Gouiri":"أمين غويري","Amine Harit":"أمين حارث","Amir Rrahmani":"أمير رحماني","Anass Salah-Eddine":"أنس صلاح الدين","Andoni Iraola":"أندوني إيراولا","Andrea Cambiaso":"أندريا كامبياسو","Andreas Christensen":"أندرياس كريستنسن","Andrej Kramarić":"أندري كراماريتش","Andrey Santos":"أندري سانتوس","Andriy Lunin":"أندري لونين","André Onana":"أندريه أونانا","André-Frank Zambo Anguissa":"أندريه فرانك زامبو أنغيسا","Andy Diouf":"أندي ضيوف","Andy Robertson":"أندرو روبرتسون","Ange-Yoan Bonny":"أنجي يوان بوني","Angel Gomes":"أنجيل غوميز","Angeliño":"أنجيلينو","Anis Ben Slimane":"أنيس بن سليمان","Anis Hadj Moussa":"أنيس حاج موسى","Anis Khemaissia":"أنيس خميسية","Ante Budimir":"أنتي بوديمير","Anthony Elanga":"أنتوني إيلانغا","Anthony Mandrea":"أنتوني ماندريا","Antoine Griezmann":"أنطوان غريزمان","Antoine Semenyo":"أنطوان سيمينيو","Anton Stach":"أنطون ستاخ","Antonio Rüdiger":"أنطونيو روديغر","Archie Gray":"آرشي غراي","Arda Güler":"أردا غولر","Ardon Jashari":"أردون جاشاري","Arkadiusz Milik":"أركاديوش ميليك","Artem Dovbyk":"أرتيم دوفبيك","Arthur Theate":"آرثر ثيت","Assane Diao":"أساني دياو","Aurélien Tchouaméni":"أوريلين تشواميني","Awad Aman":"عواد أمان","Axel Disasi":"أكسيل ديساسي","Ayden Heaven":"آيدن هيفن","Ayman Yahya":"أيمن يحيى","Aymen Dahmen":"أيمن دحمان","Aymen Mahious":"أيمن محيوس","Aymeric Laporte":"إيميرك لابورت","Ayoub Abdellaoui":"أيوب عبد اللاوي","Ayoub El Kaabi":"أيوب الكعبي","Ayoub Ghezala":"أيوب غزالة","Ayyoub Bouaddi":"أيوب بوعدي","Azzedine Ounahi":"عز الدين أوناحي","Aïssa Boudechicha":"عيسى بودشيشة","Aïssa Laïdouni":"عيسى العيدوني","Aïssa Mandi":"عيسى ماندي","Baghdad Bounedjah":"بغداد بونجاح","Bara Sapoko Ndiaye":"بارا سابوكو ندياي","Bart Verbruggen":"بارت فيربروغين","Bazoumana Touré":"بازومانا توريه","Benjamin Pavard":"بنجامين بافار","Benjamin Šeško":"بنيامين شيشكو","Benoît Badiashile":"بينوا بادياشيلي","Bento":"بينتو","Bento Matheus":"بينتو ماتيوس","Bernardo Silva":"برناردو سيلفا","Bilal El Khannouss":"بلال الخنوس","Billel Messaoudi":"بلال مسعودي","Billy Gilmour":"بيلي غيلمور","Boualem Khoukhi":"بوعلام خوخي","Boubacar Kamara":"أبو بكر كامارا","Boulaye Dia":"بولايي ديا","Bradley Barcola":"برادلي باركولا","Brahim Díaz":"إبراهيم دياز","Brandon Austin":"براندون أوستين","Brandon Mechele":"براندون ميشيل","Brian Fariñas":"بريان فاريناس","Brian Madjo":"برايان مادجو","Bruno Fernandes":"برونو فرنانديز","Bruno Guimarães":"برونو غيمارايش","Bruno Génésio":"برونو جينيسيو","Bryan Cristante":"برايان كريستانتي","Bryan Mbeumo":"بريان مبيومو","Bryan Zaragoza":"بريان ثاراغوثا","Bukayo Saka":"بوكايو ساكا","Calvin Ramsay":"كالفين رامزي","Cameron Archer":"كاميرون آرتشر","Carles Martínez Novell":"كارليس مارتينيز نوفيل","Carlo Pinsoglio":"كارلو بنسوليو","Carlos Baleba":"كارلوس باليبا","Carlos Espí":"كارلوس إسبي","Carney Chukwuemeka":"كارني تشوكويميكا","Casper Tengstedt":"كاسبر تنغستيد","Chahreddine Boukholda":"شهر الدين بوخلدة","Charles De Ketelaere":"تشارلز دي كاتيلايير","Chido Obi":"تشيدو أوبي","Chouaib Keddad":"شعيب كداد","Chouaïb Keddad":"شعيب كداد","Chris Führich":"كريس فيهريش","Christian Pulisic":"كريستيان بوليسيتش","Christopher Nkunku":"كريستوفر نكونكو","Christos Tzolis":"كريستوس تزوليس","Claudinho":"كلاودينيو","Claudio Echeverri":"كلاوديو إتشيفيري","Clément Lenglet":"كليمان لينغليه","Cody Gakpo":"كودي غاكبو","Cole Palmer":"كول بالمر","Conor Bradley":"كونور برادلي","Conor Gallagher":"كونور غالاغر","Cristhian Mosquera":"كريستيان موسكيرا","Cristian Chivu":"كريستيان كيفو","Cristian Romero":"كريستيان روميرو","Cristiano Ronaldo":"كريستيانو رونالدو","Crysencio Summerville":"كريسينسيو سامرفيل","Cyril Ngonge":"سيريل نغونغي","Dakonam Ortega Djené":"دجينيه داكونام","Dan Burn":"دان بورن","Dani Olmo":"داني أولمو","Daniel Maldini":"دانييل مالديني","Daniel Svensson":"دانيال سفينسون","Daniel Yáñez":"دانييل يانيز","Daniele Rugani":"دانييلي روغاني","Danilo Pereira":"دانيلو بيريرا","Danny Welbeck":"داني ويلبيك","Darwin Núñez":"داروين نونيز","Dastan Satpayev":"داستان ساتباييف","David Neres":"دافيد نيريس","David Raum":"ديفيد راوم","David Raya":"دافيد رايا","Davide Frattesi":"دافيدي فراتيسي","Dayot Upamecano":"دايو أوباميكانو","Dean Huijsen":"دين هاوسن","Declan Rice":"ديكلان رايس","Dejan Kulusevski":"ديان كولوسيفسكي","Denzel Dumfries":"دينزل دومفريس","Derek Cornelius":"ديريك كورنيليوس","Destiny Udogie":"ديستيني أودوجي","Devyne Rensch":"ديفين رينش","Diant Ramaj":"ديانت راماج","Diego Caito":"دييغو كايتو","Diego Coppola":"دييغو كوبولا","Diego Maradona":"دييغو مارادونا","Diego Moreira":"دييغو موريرا","Diego Simeone":"دييغو سيميوني","Diogo Costa":"ديوغو كوستا","Diogo Dalot":"ديوغو دالوت","Diogo Jota":"ديوغو جوتا","Diógenes":"ديوغينيس","Diógenes Vinicius da Silva":"ديوغينيس","Dion Lopy":"ديون لوبي","Divin Mubama":"ديفين موباما","Djed Spence":"جد سبينس","Djené Dakonam":"دجينيه داكونام","Dodi Lukébakio":"دودي لوكيباكيو","Dominic Calvert-Lewin":"دومينيك كالفيرت ليوين","Dominic Solanke":"دومينيك سولانكي","Dominik Greif":"دومينيك غرايف","Dominik Kotarski":"دومينيك كوتارسكي","Dominik Livaković":"دومينيك ليفاكوفيتش","Dominik Szoboszlai":"دومينيك سوبوسلاي","Donyell Malen":"دونيل مالين","Douglas Luiz":"دوغلاس لويز","Douglas Luiz Soares de Paulo":"دوغلاس لويز","Dro Fernández":"درو فرنانديز","Dušan Vlahović":"دوشان فلاهوفيتش","Dávid Hancko":"دافيد هانكو","Désiré Doué":"ديزيريه دويه","Eberechi Eze":"إيبيريتشي إيزي","Eder Aller":"إيدر ألير","Edmond Tapsoba":"إدموند تابسوبا","Edon Zhegrova":"إيدون جيغروفا","Eduardo Camavinga":"إدواردو كامافينغا","El Hadji Malick Diouf":"الحاج مالك ضيوف","El Mahdy Soliman":"مهدي سليمان","Elias Achouri":"إلياس عاشوري","Elias Benkara":"إلياس بن قارة","Eliesse Ben Seghir":"إلياس بن صغير","Eljif Elmas":"إليف إلماس","Elliot Anderson":"إليوت أندرسون","Emam Ashour":"إمام عاشور","Emerson Palmieri":"إيمرسون بالميري","Emiliano Buendía":"إميليانو بوينديا","Emiliano Martínez":"إيميليانو مارتينيز","Emmanuel Emegha":"إيمانويل إيميغا","Emmanuel Gómez":"إيمانويل غوميز","Emre Can":"إمري جان","Endrick":"إندريك","Enzo Fernández":"إنزو فرنانديز","Enzo Maresca":"إنزو ماريسكا","Equi Fernández":"إيزيكيل فرنانديز","Eric Ramires":"إيريك راميريس","Erling Haaland":"إيرلينغ هالاند","Ernest Nuamah":"إرنست نواما","Ernest Poku":"إرنست بوكو","Erwan Colas":"أيروان كولاس","Esteban Lepaul":"إستيبان لوبول","Ethan Nwaneri":"إيثان نوانيري","Evan Ndicka":"إيفان نديكا","Evann Guessand":"إيفان غويساند","Exequiel Palacios":"إكسيكييل بالاسيوس","Ezri Konsa":"إزري كونسا","Fabian Schär":"فابيان شير","Fabio Miretti":"فابيو ميريتي","Fabián Ruiz":"فابيان رويز","Fabinho":"فابينيو","Facundo Medina":"فاكوندو ميدينا","Faisal Al-Ghamdi":"فيصل الغامدي","Farhah Al-Shamrani":"فرحة الشمراني","Farid Boulaya":"فريد بولاية","Farid Chaâl":"فريد شعال","Farid El Melali":"فريد الملالي","Faris Abdi":"فارس عابدي","Farès Chaïbi":"فارس شايبي","Fawaz Al-Sqoor":"فواز الصقور","Federico Chiesa":"فيديريكو كييزا","Federico Dimarco":"فيديريكو ديماركو","Federico Gatti":"فيديريكو غاتي","Federico Valverde":"فيديريكو فالفيردي","Felix Nmecha":"فيليكس نميتشا","Ferjani Sassi":"فرجاني ساسي","Ferland Mendy":"فيرلاند ميندي","Fermín López":"فيرمين لوبيز","Ferran Torres":"فيران توريس","Fikayo Tomori":"فيكايو توموري","Filip Jörgensen":"فيليب يورجنسن","Finn Dahmen":"فين دحمان","Firas Al-Brikan":"فراس البريكان","Florian Wirtz":"فلوريان فيرتز","Francesco Acerbi":"فرانشيسكو أتشيربي","Francesco Camarda":"فرانشيسكو كامردا","Francesco Pio Esposito":"فرانشيسكو بيو إسبوسيتو","Francisco Conceição":"فرانسيسكو كونسيساو","Francisco Trincão":"فرانسيسكو ترينكاو","Francisco Soares":"تيكينيو سواريس","Francisco das Chagas Soares dos Santos":"تيكينيو سواريس","Franck Etouga":"فرانك إتوغا","Franck Kessié":"فرانك كيسي","Franco Mastantuono":"فرانكو ماستانتونو","Frank Anguissa":"أندريه فرانك أنغيسا","Freddie Woodman":"فريدي وودمان","Frenkie de Jong":"فرينكي دي يونغ","Gabriel Jesus":"غابرييل جيسوس","Gabriel Magalhães":"غابرييل ماغالهايس","Gabriel Martinelli":"غابرييل مارتينيلي","Gabriel Moscardo":"غابرييل موسكاردو","Gabriel Slonina":"غابرييل سلونينا","Galeno":"غالينو","Gavi":"غافي","Geoffrey Kondogbia":"جيفري كوندوغبيا","George Ilenikhena":"جورج إلينيخينا","Georginio Wijnaldum":"جورجينيو فينالدوم","Geovany Quenda":"جيوفاني كيندا","Gerónimo Rulli":"جيرونيمو رولي","Gessime Yassine":"ياسين جسيم","Gian Piero Gasperini":"جيان بييرو غاسبيريني","Gianluca Mancini":"جيانلوكا مانشيني","Gianluca Prestianni":"جيانلوكا بريستياني","Gianluca Scamacca":"جيانلوكا سكاماكا","Gianluigi Donnarumma":"جانلويجي دوناروما","Giannis Konstantelias":"يانيس كونستانتيلياس","Giorgi Mamardashvili":"جيورجي مامارداشفيلي","Giorgio Scalvini":"جورجيو سكالفيني","Giovani Henrique":"جيوفاني هنريكي","Giovani Lo Celso":"جيوفاني لو سيلسو","Giovanni Di Lorenzo":"جيوفاني دي لورينزو","Giovanni Leoni":"جيوفاني ليوني","Giuliano Simeone":"جوليانو سيميوني","Gonçalo Inácio":"غونسالو إيناسيو","Gonçalo Ramos":"غونسالو راموس","Gregor Kobel":"غريغور كوبل","Guglielmo Vicario":"غولييلمو فيكاريو","Gustavo Varela":"غوستافو فاريلا","Guus Til":"جوس تيل","Guéla Doué":"غويلا دويه","Guilherme Torres":"غيليرمي توريس","Hadi Al-Hourani":"هادي الحوراني","Haissem Hassan":"هيثم حسن","Haithem Loucif":"هيثم لوصيف","Hakan Calhanoglu":"هاكان تشالهانوغلو","Hakan Çalhanoğlu":"هاكان تشالهانوغلو","Hakim Ziyech":"حكيم زياش","Hamad Al-Yami":"حمد اليامي","Hamada Sedki":"حمادة صدقي","Hamed Al-Ghamdi":"حامد الغامدي","Hamed Al-Shanqiti":"حامد الشنقيطي","Hamed Traorè":"حامد تراوري","Hamza Abdelkarim":"حمزة عبد الكريم","Hamza Alaa":"حمزة علاء","Hamza Rafia":"حمزة رفيعة","Hans Vanaken":"هانز فاناكن","Hansi Flick":"هانزي فليك","Haroune Camara":"هارون كمارا","Harrison Ashby":"هاريسون أشبي","Harry Amass":"هاري أماس","Harry Kane":"هاري كين","Harry Maguire":"هاري ماغواير","Harvey Barnes":"هارفي بارنيس","Harvey Elliott":"هارفي إليوت","Hashim Ali":"هاشم علي","Hassan Al-Haydos":"حسن الهيدوس","Hassan Al-Tambakti":"حسان تمبكتي","Hassan Kadesh":"حسن كادش","Hayder Abdulkareem":"حيدر عبد الكريم","Hazem Mastouri":"حازم المستوري","Henrikh Mkhitaryan":"هنريخ مخيتاريان","Hicham Boudaoui":"هشام بوداوي","Himad Abdelli":"حمد عبدلي","Hossam Abdelmaguid":"حسام عبد المجيد","Hossam Ashraf":"حسام أشرف","Houcine Benayada":"حسين بن عيادة","Houssam Ghacha":"حسام الدين غشة","Houssem Aouar":"حسام عوار","Houssem Tka":"حسام تقا","Hugo Ekitike":"هوغو إيكيتيكي","Hugo Souza":"هوغو سوزا","Hussein Ammouta":"الحسين عموتة","Hussein El Shahat":"حسين الشحات","Ian Maatsen":"إيان ماتسين","Ibrahim Adel":"إبراهيم عادل","Ibrahim Maza":"إبراهيم مازة","Ibrahim Mbaye":"إبراهيم مباي","Ibrahima Konaté":"إبراهيما كوناتي","Idrissa Gueye":"إدريسا غي","Igor Matanović":"إيغور ماتانوفيتش","Igor Paixão":"إيغور بايشاو","Ilan Kebbal":"إيلان قبال","Ilias Akhomach":"إلياس أخوماش","Iliman Ndiaye":"إليمان ندياي","Illan Meslier":"إيلان ميلييه","Illia Zabarnyi":"إيليا زابارني","Ilyes Chetti":"إلياس شتي","Imadeddine Azzi":"عماد الدين عزي","Ismael Saibari":"إسماعيل صيباري","Ismaël Bennacer":"إسماعيل بن ناصر","Ismaël Gharbi":"إسماعيل الغربي","Ivan Perišić":"إيفان بيريشيتش","Ivan Provedel":"إيفان بروفيديل","Ivor Pandur":"إيفور باندور","Iván Fresneda":"إيفان فريسنيدا","Iñigo Martínez":"إينيغو مارتينيز","Ivan Toney":"إيفان توني","Jack Grealish":"جاك غريليش","Jacob Murphy":"جاكوب ميرفي","Jacob Ramsey":"جاكوب رامزي","Jamal Musiala":"جمال موسيالا","James Maddison":"جيمس ماديسون","James Trafford":"جيمس ترافورد","Jamie Gittens":"جيمي جيتنز","Jan Oblak":"يان أوبلاك","Jan Paul van Hecke":"يان باول فان هيكي","Jan-Carlo Simić":"جان كارلو سيميتش","Janis Blaswich":"يانيس بلاسفيتش","Jaouen Hadjam":"جوين حجام","Jarell Quansah":"جاريل كوانساه","Jarrad Branthwaite":"جاراد برانثويت","Jean Butez":"جان بوتيز","Jean Vercruysse":"جان فيركريس","Jean-Yves Monimofou":"جان إيف مونيموفو","Jeffrey de Lange":"جيفري دي لانج","Jens Cajuste":"ينس كايوستي","Jens Wissing":"ينس فيسنغ","Jeremie Frimpong":"جيريمي فريمبونغ","Jesper Lindstrøm":"جيسبر ليندستروم","Jesse Bisiwu":"جيسي بيسيوو","Jesús Fortea":"خيسوس فورتيا","Jhon Durán":"جون دوران","Jhon Lucumí":"جون لوكومي","Joan Garcia":"جوان غارسيا","Joane Gadou":"جوان غادو","Joaquin Seys":"خواكين سيس","Jobe Bellingham":"جوب بيلينغهام","Joe Gomez":"جو غوميز","Joe Willock":"جوزيف ويلوك","Joelinton":"جويلينتون","Joey Veerman":"جوي فيرمان","Johan Manzambi":"يوهان مانزامبي","John McGinn":"جون مكجين","John Stones":"جون ستونز","Johnny Cardoso":"جوني كاردوسو","Jonas Hofmann":"يوناس هوفمان","Jonas Urbig":"يوناس أوربيغ","Jonathan Burkardt":"جوناثان بوركارد","Jonathan David":"جوناثان ديفيد","Jonathan Tah":"يوناتان تاه","Jordan Henderson":"جوردان هندرسون","Jordan Pickford":"جوردان بيكفورد","Jorge Cestero":"خورخي سيسترو","Jorrel Hato":"يوريل هاتو","Josep Martínez":"جوسيب مارتينيز","Josh Acheampong":"جوش أتشيمبونغ","Josh Wilson-Esbrand":"جوش ويلسون إسبراند","Josha Vagnoman":"يوزوا فاغنومان","Joshua Kimmich":"يوشوا كيميش","Joshua Zirkzee":"جوشوا زيركزي","Josip Stanišić":"يوسيب ستانيشيتش","Josip Šutalo":"جوسيب سوتالو","José María Giménez":"خوسيه خيمينيز","José Mourinho":"جوزيه مورينيو","João Cancelo":"جواو كانسيلو","João Félix":"جواو فيليكس","João Neves":"جواو نيفيش","João Palhinha":"جواو بالينيا","Joško Gvardiol":"يوشكو غفارديول","Juan Cabal":"خوان كابال","Juan Caballero":"خوان كابال","Juan Musso":"خوان موسو","Jude Bellingham":"جود بيلينغهام","Jules Koundé":"جول كوندي","Julian Brandt":"يوليان براندت","Julian Ryerson":"جوليان رايرسون","Julián Alvarez":"خوليان ألفاريز","Julián Álvarez":"خوليان ألفاريز","Julián Quiñones":"خوليان كينيونيس","Jurriën Timber":"يورين تيمبر","Jérémie Boga":"جيريمي بوجا","Jérémy Doku":"جيريمي دوكو","Jérémy Jacquet":"جيريمي جاكيت","Kai Havertz":"كاي هافيرتز","Kaide Gordon":"كايد جوردون","Kaio César":"كايو سيزار","Kalidou Koulibaly":"كاليدو كوليبالي","Kalvin Phillips":"كالفين فيليبس","Kamil Grabara":"كاميل غرابارا","Karim Adeyemi":"كريم أديمي","Karim Benzema":"كريم بنزيما","Karim El Debes":"كريم الدبيس","Karim Fouad":"كريم فؤاد","Karim Hafez":"كريم حافظ","Karl Darlow":"كارل دارلو","Kenan Yıldız":"كنان يلدز","Kennet Eichhorn":"كينيت آيكهورن","Kepa Arrizabalaga":"كيبا أريزابالاغا","Kerim Alajbegović":"كريم ألايبغوفيتش","Kevin Danso":"كيفن دانسو","Kevin De Bruyne":"كيفن دي بروين","Kevin Schade":"كيفن شايد","Khaled Ben Yahia":"خالد بن يحيى","Khalil Ayari":"خليل العياري","Khvicha Kvaratskhelia":"خفيتشا كفاراتسخيليا","Khéphren Thuram":"كيفرين تورام","Kingsley Coman":"كينغسلي كومان","Kobbie Mainoo":"كوبي ماينو","Koke":"كوكي","Koni De Winter":"كوني دي فينتر","Konrad Laimer":"كونراد لايمر","Konstantinos Karetsas":"كونستانتينوس كاريتساس","Konstantinos Koulierakis":"كونستانتينوس كوليراكيس","Kostas Tsimikas":"كوستاس تسيميكاس","Kouceila Boualia":"كسيلة بوعالية","Kristijan Jakić":"كريستيان جاكيتش","Kristjan Asllani":"كريستيان أسلاني","Kylian Mbappé":"كيليان مبابي","Lahlou Akhrib":"لحلو أخريب","Lamare Bogarde":"لامار بوغارد","Lamine Camara":"لامين كامارا","Lamine N'Diaye":"لامين ندياي","Lamine Yamal":"لامين يامال","Larbi Tabti":"العربي تابتي","Lassine Sinayoko":"لاسين سينايوكو","Lautaro Blanco":"لاوتارو بلانكو","Lautaro Martínez":"لاوتارو مارتينيز","Lautaro Rivero":"لاوتارو ريفيرو","Lautaruo Rivero":"لاوتارو ريفيرو","Leandro Trossard":"لياندرو تروسار","Lee Kang-in":"لي كانغ إن","Lennart Karl":"لينارت كارل","Leny Yoro":"ليني يورو","Leon Goretzka":"ليون غوريتسكا","Leonardo Balerdi":"ليوناردو باليردي","Leonardo Ponzio":"ليوناردو بونزيو","Leonardo Spinazzola":"ليوناردو سبينازولا","Levi Colwill":"ليفي كولويل","Lewis Miley":"لويس مايلي","Lionel Messi":"ليونيل ميسي","Lisandro Martínez":"ليساندرو مارتينيز","Lloyd Kelly":"لويد كيلي","Lorenzo Lucca":"لورينزو لوكا","Lorenzo Pellegrini":"لورينزو بيليغريني","Lorenzo Sgarbi":"لورينزو سيجاربي","Louis Mafouta":"لويس مافوتا","Lovro Majer":"لوفرو ماير","Loïc Badé":"لويك بادي","Loïs Openda":"لويس أوبندا","Luca Zidane":"لوكا زيدان","Lucas Beraldo":"لوكاس بيرالدو","Lucas Bergvall":"لوكاس بيرغفال","Lucas Chevalier":"لوكاس شوفالييه","Lucas Da Cunha":"لوكاس دا كونا","Lucas Digne":"لوكاس ديني","Lucas Hernandez":"لوكاس هيرنانديز","Lucas Vázquez":"لوكاس فاسكيز","Luciano Spalletti":"لوتشانو سباليتي","Luis Díaz":"لويس دياز","Luis Enrique":"لويس إنريكي","Luka Jović":"لوكا يوفيتش","Luka Modrić":"لوكا مودريتش","Luka Sučić":"لوكا سوتشيتش","Luka Vušković":"لوكا فوسكوفيتش","Luke Shaw":"لوك شاو","Lukáš Horníček":"لوكاش هورنيتشيك","Maarten Vandevoordt":"مارتن فانديفوردت","Maghnes Akliouche":"ماغنيس أكليوش","Mahamadou Doumbia":"محمدو دومبيا","Mahmoud Bentayg":"محمود بنتايك","Mahmoud Hamdy":"محمود الونش","Mahmoud Saber":"محمود صابر","Mahmoud Trézéguet":"تريزيغيه","Majed Qasheesh":"ماجد قشيش","Malang Sarr":"مالانغ سار","Malcom":"مالكوم","Malick Fofana":"مالك فوفانا","Malick Thiaw":"مالك ثياو","Malik Tillman":"مالك تيلمان","Malo Gusto":"مالو غوستو","Mamadou Sarr":"مامادو سار","Mandela Keita":"مانديلا كيتا","Manu Koné":"مانو كوني","Manuel Akanji":"مانويل أكانجي","Manuel Locatelli":"مانويل لوكاتيلي","Manuel Neuer":"مانويل نوير","Marash Kumbulla":"ماراش كومبولا","Marc Bernal":"مارك بيرنال","Marc Casadó":"مارك كاسادو","Marc Cucurella":"مارك كوكوريا","Marc Guéhi":"مارك غيهي","Marc Pubill":"مارك بوبيل","Marc-André ter Stegen":"مارك أندريه تير شتيغن","Marc-Vivien Foé":"مارك فيفيان فويه","Marcel Sabitzer":"مارسيل سابيتسر","Marcelo Brozović":"مارسيلو بروزوفيتش","Marco Bizot":"ماركو بيزوت","Marco Carnesecchi":"ماركو كارنيسكي","Marco Pašalić":"ماركو باشاليتش","Marcos Leonardo":"ماركوس ليوناردو","Marcos Llorente":"ماركوس يورينتي","Marcos Senesi":"ماركوس سينيسي","Marcus Bettinelli":"ماركوس بتينلي","Marcus Rashford":"ماركوس راشفورد","Marcus Thuram":"ماركوس تورام","Marin Pongračić":"مارين بونغراتشيتش","Mario Gila":"ماريو غيلا","Mario Hermoso":"ماريو هيرموسو","Mario Mitaj":"ماريو ميتاي","Mario Pašalić":"ماريو باشاليتش","Mark Flekken":"مارك فليكين","Marquinhos":"ماركينيوس","Marten de Roon":"مارتن دي رون","Martin Baturina":"مارتن باتورينا","Martin Dúbravka":"مارتن دوبرافكا","Martin Terrier":"مارتن تيريير","Martin Ødegaard":"مارتن أوديغارد","Martín Zubimendi":"مارتن زوبيميندي","Marwan Al-Sahafi":"مروان الصحفي","Marwan Attia":"مروان عطية","Marwane Saâdane":"مروان سعدان","Mason Mount":"ماسون ماونت","Massimiliano Allegri":"ماسيميليانو أليغري","Mateo Kovačić":"ماتيو كوفاتشيتش","Mateo Retegui":"ماتيو ريتيغي","Matheus Cunha":"ماتيوس كونيا","Matheus Martinelli":"ماتيوس مارتينيلي","Matheus Nunes":"ماتيوس نونيز","Matheus Pereira":"ماتيوس بيريرا","Mathys Tel":"ماتيس تيل","Mathías Olivera":"ماتياس أوليفيرا","Matias Fernandez-Pardo":"ماتياس فرنانديز باردو","Matteo Gabbia":"ماتيو غابيا","Matteo Politano":"ماتيو بوليتانو","Matteo Ruggeri":"ماتيو روجيري","Matthias Jaissle":"ماتياس يايسله","Matthijs de Ligt":"ماتيس دي ليخت","Matty Cash":"ماتي كاش","Matvei Safonov":"ماتفي سافونوف","Matvey Safonov":"ماتفي سافونوف","Matías Soulé":"ماتياس سولي","Mauro Júnior":"ماورو جونيور","Max Dowman":"ماكس داومان","Maxence Lacroix":"ماكسونس لاكروا","Maxim De Cuyper":"مكسيم دي كويبر","Maximilian Beier":"ماكسيميليان باير","Maximilian Mittelstädt":"مكسيمليان ميتلشتيت","Mehdi Boudjemaa":"مهدي بوجمعة","Melvin Mastil":"ملفين ماستيل","Merouane Zerrouki":"مروان زروقي","Meshaal Barsham":"مشعل برشم","Messala Merbah":"ميسالا مرباح","Michael Carrick":"مايكل كاريك","Michael Kayode":"مايكل كايودي","Michael Olise":"مايكل أوليسيه","Michele Di Gregorio":"ميكيلي دي غريغوريو","Micky van de Ven":"ميكي فان دي فان","Mika Godts":"ميكا غودتس","Mike Maignan":"مايك ماينيان","Mike Penders":"مايك بندرس","Mikel Arteta":"ميكل أرتيتا","Mikel Merino":"ميكيل ميرينو","Mikel Oyarzabal":"ميكيل أويارزابال","Mikey Moore":"مايكي مور","Mile Svilar":"ميل سفيلار","Milos Kerkez":"ميلوش كيركيز","Mohamed Abdelmonem":"محمد عبد المنعم","Mohamed Alaa":"محمد علاء","Mohamed Ali Ben Hammouda":"محمد علي بن حمودة","Mohamed Ali Ben Romdhane":"محمد علي بن رمضان","Mohamed Amine Ben Hamida":"محمد أمين بن حميدة","Mohamed Amine Madani":"محمد أمين مدني","Mohamed Amoura":"محمد الأمين عمورة","Mohamed Belloumi":"محمد بلومي","Mohamed Benkhemassa":"محمد بن خماسة","Mohamed El Shenawy":"محمد الشناوي","Mohamed Hany":"محمد هاني","Mohamed Idir Hadid":"محمد إيدير حديد","Mohamed Islam Belkhir":"محمد إسلام بالخير","Mohamed Kader Meïté":"محمد قادر ميتي","Mohamed Kanno":"محمد كنو","Mohamed Nasraoui":"محمد نصراوي","Mohamed Reda Boumechra":"محمد رضا بومشرا","Mohamed Réda Hamidi":"محمد رضا حميدي","Mohamed Salah":"محمد صلاح","Mohamed Seha":"محمد سيحا","Mohamed Sherif":"محمد شريف","Mohamed Simakan":"محمد سيماكان","Mohammed Al-Breik":"محمد البريك","Mohammed Al-Manai":"محمد المناعي","Mohammed Al-Owais":"محمد العويس","Mohammed Al-Rubaie":"محمد الربيعي","Mohammed Barnawi":"محمد برناوي","Mohammed Benkhemassa":"محمد بن خماسة","Mohammed Camara":"محمد كامارا","Mohammed Kudus":"محمد قدوس","Mohammed Mahzari":"محمد محزري","Mohammed Maran":"محمد مران","Mohammed Muntari":"محمد مونتاري","Mohammed Waad":"محمد وعد","Mohanad Lasheen":"مهند لاشين","Moisés Caicedo":"مويسيس كايسيدو","Monsef Bakrar":"منصف بقرار","Montassar Talbi":"منتصر الطالبي","Morgan Gibbs-White":"مورغان جيبس وايت","Morgan Rogers":"مورغان روجرز","Morten Hjulmand":"مورتن هيولماند","Mory Diaw":"موري دياو","Moslem Anatouf":"مسلم أناتوف","Mostafa El Zenary":"مصطفى الزناري","Mostafa Mohamed":"مصطفى محمد","Mostafa Shobeir":"مصطفى شوبير","Mostafa Ziko":"مصطفى زيكو","Mostapha Bott":"مصطفى بوط","Moteb Al-Harbi":"متعب الحربي","Mouhib Chamakh":"مهيب الشامخ","Moussa Diaby":"موسى ديابي","Moussa Niakhaté":"موسى نياخاتي","Moutaz Neffati":"معتز نفاتي","Muath Faqeehi":"معاذ فقيهي","Mudasiru Salifu":"موداسيرو ساليفو","Muhannad Al-Shanqeeti":"مهند الشنقيطي","Mukhtar Ali":"مختار علي","Munir Mohamedi":"منير محمدي","Murad Hawsawi":"مراد هوساوي","Mykhailo Mudryk":"ميخايلو مودريك","Myles Lewis-Skelly":"مايلز لويس سكيلي","N'Golo Kanté":"نغولو كانتي","Nabil Bentaleb":"نبيل بن طالب","Nabil Maâloul":"نبيل معلول","Nacho Fernández":"ناتشو فرنانديز","Nader Al-Sharari":"نادر الشراري","Nadiem Amiri":"نديم أميري","Nahuel Molina":"ناهويل مولينا","Naoufel El Hannach":"نوفل الحناش","Nasser Al-Dawsari":"ناصر الدوسري","Nasser Mansi":"ناصر منسي","Nathan Aké":"ناثان أكي","Nathan Ngoy":"ناثان نغويي","Nathan Tella":"ناثان طلا","Nawaf Al-Aqidi":"نواف العقيدي","Nawaf Boushal":"نواف بوشل","Nayef Aguerd":"نايف أكرد","Neal Maupay":"نيال موباي","Neil El Aynaoui":"نائل العيناوي","Nejc Gradišar":"نيتس غراديشار","Neymar":"نيمار","Niccolò Pisilli":"نيكولو بيزيلي","Nick Woltemade":"نيك فولتيماده","Nico O'Reilly":"نيكو أورايلي","Nico Paz":"نيكو باز","Nico Schlotterbeck":"نيكو شلوتربيك","Nico Williams":"نيكو ويليامز","Nicolas Jackson":"نيكولاس جاكسون","Nicolas Raskin":"نيكولاس راسكين","Nicolás Otamendi":"نيكولاس أوتامندي","Nicolás Tagliafico":"نيكولاس تاغليافيكو","Nicolò Barella":"نيكولو باريلا","Nicolò Fagioli":"نيكولو فاجيولي","Nikita Contini":"نيكيتا كونتيني","Niklas Lomb":"نيكلاس لومب","Niko Kovač":"نيكو كوفاتش","Nikola Vlašić":"نيكولا فلاشيتش","Noa Lang":"نوا لانغ","Noah Atubolu":"نوا أتوبولو","Noah Mbamba":"نواه مبامبا","Nobel Mendy":"نوبل ميندي","Noni Madueke":"نوني مادويكي","Nouh Mohamed El Abd":"نوح محمد العبد","Noussair Mazraoui":"نصير مزراوي","Nuno Tavares":"نونو تافاريس","Obed Vargas":"أوبيد فارغاس","Oday Dabbagh":"عدي الدباغ","Odysseas Vlachodimos":"أوديسياس فلاكوديموس","Oliwier Zych":"أوليفير زيخ","Ollie Watkins":"أولي واتكينز","Omar AbdulAziz":"عمر عبد العزيز","Omar El Saaiy":"عمر الساعي","Omar Gaber":"عمر جابر","Omar Marmoush":"عمر مرموش","Omar Moawad":"عمر معوض","Omari Hutchinson":"أوماري هاتشينسون","Osama Faisal":"أسامة فيصل","Otávio":"أوتافيو","Oualid Malki":"وليد المالكي","Ousmane Dembélé":"عثمان ديمبيلي","Oussama Benbot":"أسامة بن بوط","Oussama Targhalline":"أسامة ترغلين","Pape Gueye":"باب غي","Pape Matar Sarr":"باب ماتار سار","Patrick Dorgu":"باتريك دورغو","Patrick Drewes":"باتريك دريفس","Patrik Schick":"باتريك شيك","Pau Cubarsí":"باو كوبارسي","Pau Navarro":"باو نافارو","Pau Torres":"باو توريس","Paul Mendy":"بول ميندي","Paulo Dybala":"باولو ديبالا","Pedri":"بيدري","Pedro Miguel":"بيدرو ميغيل","Pedro Neto":"بيدرو نيتو","Pedro Lima":"بيدرو ليما","Pedro Iarley":"بيدرو ليما","Pedro Iarley Lima":"بيدرو ليما","Pedro Porro":"بيدرو بورو","Pep Chavarría":"بيب شافاريا","Pervis Estupiñán":"بيرفيس إستوبينيان","Petar Musa":"بيتر موسى","Petar Sučić":"بيتار سوتشيتش","Phil Foden":"فيل فودين","Pierluigi Gollini":"بييرلويجي جوليني","Piero Hincapié":"بييرو هينكابي","Pierre Kalulu":"بيير كالولو","Pierre-Emile Højbjerg":"بيير-إيميل هويبيرغ","Pietro Terracciano":"بيترو تيراكيانو","Pio Esposito":"بيو إسبوسيتو","Piotr Zieliński":"بيوتر زيلينسكي","Predrag Rajković":"بريدراغ رايكوفيتش","Quinten Timber":"كونتين تيمبير","Radu Drăgușin":"رادو دراجوشين","Rafa Marín":"رافا مارين","Rafa Mujica":"رافا موخيكا","Rafael Leão":"رافائيل لياو","Raffaele Di Gennaro":"رافاييل دي جينارو","Rafik Belghali":"رفيق بلغالي","Raghed Al-Najjar":"راغد النجار","Rakan Kaabi":"راكان كعبي","Ramires":"راميريس","Ramirez":"راميريس","Ramiz Zerrouki":"رامز زروقي","Ramy Bensebaini":"رامي بن سبعيني","Ramy Rabia":"رامي ربيعة","Randal Kolo Muani":"راندال كولو مواني","Raphinha":"رافينيا","Rasmus Højlund":"راسموس هويلوند","Rayan Aït-Nouri":"ريان آيت نوري","Rayan Cherki":"ريان شرقي","Rayan Elloumi":"ريان اللومي","Rayane Mahrouz":"ريان محروز","Reda Benchaa":"رضا بن شاعة","Reda Slim":"رضا سليم","Redouane Halhal":"رضوان حلحال","Reece James":"ريس جيمس","Renan Lodi":"رينان لودي","Renato Veiga":"ريناتو فيغا","Riad Benayad":"رياض بن عياد","Riccardo Calafiori":"ريكاردو كالافيوري","Richard Ríos":"ريتشارد ريوس","Richarlison":"ريتشارليسون","Rico Lewis":"ريكو لويس","Ridle Baku":"ريدل باكو","Rio Ngumoha":"ريو نغوموها","Riyad Mahrez":"رياض محرز","Robert Andrich":"روبرت أندريش","Robert Lewandowski":"روبرت ليفاندوفسكي","Robert Sánchez":"روبرت سانشيز","Roberto De Zerbi":"روبيرتو دي زيربي","Roberto Firmino":"روبرتو فيرمينو","Robin Le Normand":"روبين لو نورماند","Robin Roefs":"روبن روفس","Rodri":"رودري","Rodri Mendoza":"رودري ميندوزا","Rodrigo Bentancur":"رودريغو بنتانكور","Rodrigo De Paul":"رودريغو دي بول","Rodrigo Mendoza":"رودري ميندوزا","Rodrygo":"رودريغو","Roger Fernandes":"روجر فيرنانديز","Roger Ibañez":"روجر إيبانيز","Rolando Mandragora":"رولاندو ماندراغورا","Roman Saiss":"رومان سايس","Romelu Lukaku":"روميلو لوكاكو","Roméo Lavia":"روميو لافيا","Ronald Araújo":"رونالد أراوخو","Roony Bardghji":"روني بردجي","Ross Barkley":"روس باركلي","Ruben Amorim":"روبين أموريم","Ruben Loftus-Cheek":"روبن لوفتوس تشيك","Ruben van Bommel":"روبن فان بوميل","Ryan Gravenberch":"ريان غرافنبيرخ","Réda Halaïmia":"رضا حلايمية","Rúben Dias":"روبن دياز","Rúben Neves":"روبن نيفيز","Saad Al-Mousa":"سعد آل موسى","Saad Al-Nasser":"سعد الناصر","Sabri Ben Hessen":"صبري بن حسن","Sacha Boey":"ساشا بوي","Sadio Mané":"ساديو ماني","Said El Mala":"سعيد الملا","Salah Adel":"صلاح عادل","Salah Adil":"صلاح عادل","Salaheldin Adel Ahmed Alhassan":"صلاح الدين عادل أحمد الحسن","Salaheldin Adil":"صلاح الدين عادل","Salaheldin Adil Ahmed Alhassan":"صلاح الدين عادل أحمد الحسن","Saleh Al-Shehri":"صالح الشهري","Salem Al-Dawsari":"سالم الدوسري","Salem Al-Najdi":"سالم النجدي","Salifu Mudasiru":"موداسيرو ساليفو","Salim Boukhanchouche":"سليم بوخنشوش","Sam Beukema":"سام بيوكيما","Sami Al-Najei":"سامي النجعي","Samir Chergui":"سمير شرقي","Samir El Mourabet":"سمير المرابط","Samuel Chukwueze":"صامويل تشوكويزي","Samuel Lino":"صموئيل لينو","Samuele Inácio":"صامويل إيناسيو","Samuele Ricci":"صامويلي ريتشي","Samy Chouchane":"سامي شوشان","Samú Costa":"سامو كوستا","Sandro Tonali":"ساندرو تونالي","Santiago Beltrán":"سانتياغو بيلتران","Santiago Giménez":"سانتياغو خيمينيز","Santiago Simón":"سانتياغو سيمون","Sayfallah Ltaief":"سيف الله لطيف","Saâdi Radouani":"سعدي رضواني","Saïd Benrahma":"سعيد بن رحمة","Saïmon Bouabré":"سايمون بوابري","Scott McTominay":"سكوت مكتوميناي","Sebastian Tounekti":"سيباستيان توناكتي","Sebastiano Esposito":"سيباستيانو إسبوسيتو","Seif Gaafar":"سيف جعفر","Senne Lammens":"سيني لامينز","Senny Mayulu":"سيني مايولو","Serge Gnabry":"سيرج غنابري","Sergej Milinković-Savić":"سيرغي ميلينكوفيتش-سافيتش","Serhou Guirassy":"سرحو غيراسي","Sia Santiago Beltrán":"سانتياغو بيلتران","Simone Inzaghi":"سيموني إنزاغي","Sofiane Bayazid":"سفيان بايزيد","Sofiane Bouchar":"سفيان بوشار","Sofiane Sidi Ali":"سفيان سيدي علي","Sofyan Amrabat":"سفيان أمرابط","Sohaib Naïr":"صهيب ناير","Soufiane Benjdida":"سفيان بنجديدة","Soufiane El-Faouzi":"سفيان الفوزي","Soufiane Rahimi":"سفيان رحيمي","Stanislav Lobotka":"ستانيسلاف لوبوتكا","Stephane Keller":"ستيفان كيلر","Steven Bergwijn":"ستيفن بيرجوين","Strahinja Pavlović":"ستراهينيا بافلوفيتش","Sultan Al-Ghannam":"سلطان الغنام","Sultan Mandash":"سلطان مندش","Sven Botman":"سفين بوتمان","Sven Ulreich":"زفن أولرايش","Sverre Nypan":"سفير نيبان","Taher Mohamed":"طاهر محمد","Talal Haji":"طلال حاجي","Tammy Abraham":"تامي أبراهام","Tarek Salman":"طارق سلمان","Tawfik Bentayeb":"توفيق بن الطيب","Taylor Harwood-Bellis":"تايلور هاروود بيليس","Teun Koopmeiners":"تون كوبماينرز","Thiago Pitarch":"تياغو بيتارش","Thibaut Courtois":"تيبو كورتوا","Thomas Lemar":"توماس ليمار","Théo Hernandez":"ثيو هيرنانديز","Tijjani Reijnders":"تيجاني ريندرز","Timothy Castagne":"تيموثي كاستان","Timothy Weah":"تيموثي ويا","Tino Livramento":"تينو ليفرامينتو","Tiquinho Soares":"تيكينيو سواريس","Tom Bischof":"توم بيشوف","Tom Heaton":"توم هيتون","Tommaso Baldanzi":"توماسو بالدانزي","Tomás Araújo":"طوماس أراوخو","Tomás Cuello":"توماس كويلو","Toni Fernández":"توني فرنانديز","Tosin Adarabioyo":"توسين أدارابيويو","Trent Alexander-Arnold":"ترينت ألكسندر أرنولد","Trevoh Chalobah":"تريفوه تشالوباه","Trey Nyoni":"تري نيوني","Trézéguet":"تريزيغيه","Tyler Fletcher":"تايلر فلتشر","Tyrone Mings":"تايرون مينغز","Ugo Kadmiri":"أوغو القدميري","Ulisses Garcia":"أوليسيس غارسيا","Unai Emery":"أوناي إيمري","Unai Hernández":"أوناي هيرنانديز","Unai Simón":"أوناي سيمون","Valentín Barco":"فالنتين باركو","Valentín Carboni":"فالنتين كاربوني","Valentín Gómez":"فالنتين غوميز","Vanja Milinković-Savić":"فانيا ميلينكوفيتش سافيتش","Vasilije Adžić":"فاسيلي أدزيتش","Victor Boniface":"فكتور بونيفاس","Victor Lindelöf":"فكتور ليندلوف","Victor Osimhen":"فيكتور أوسيمين","Viktor Gyökeres":"فيكتور غيوكيريس","Vincent Kompany":"فنسنت كومباني","Vinícius Júnior":"فينيسيوس جونيور","Virgil van Dijk":"فيرجيل فان دايك","Vitaly Janelt":"فيتالي جانيلت","Vitinha":"فيتينيا","Vitor Reis":"فيتور ريس","Víctor Muñoz":"فكتور مونيوز","Vítězslav Jaroš":"فيتيزسلاف ياروش","Waldemar Anton":"فالديمار أنتون","Warren Bondo":"وارن بوندو","Warren Zaïre-Emery":"وارن زائير إيمري","Wataru Endo":"واتارو إندو","Wesley":"ويسلي","Weston McKennie":"ويستون ماكيني","William Saliba":"ويليام صليبا","Willian Pacho":"ويليان باتشو","Wilson Odobert":"ويلسون أودوبير","Wojciech Szczęsny":"فويتشيك شتشيسني","Xabi Alonso":"تشابي ألونسو","Xavi":"تشافي","Xavi Hernández":"تشافي هيرنانديز","Xavi Espart":"تشافي إسبارت","Xavi Simons":"تشافي سيمونز","Yan Couto":"يان كوتو","Yan Diomande":"يان ديوماندي","Yan Valery":"يان فاليري","Yann Aurel Bisseck":"يان أوريل بيسيك","Yann Bisseck":"يان بيسيك","Yann Sommer":"يان زومر","Yannis Lagha":"يانيس لاغا","Yasser Al-Shahrani":"ياسر الشهراني","Yasser Ibrahim":"ياسر إبراهيم","Yassin Marei":"ياسين مرعي","Yassine Bounou":"ياسين بونو","Yassir Zabiri":"ياسر زبيري","Yeremy Pino":"يريمي بينو","Yoane Wissa":"يوان ويسا","Yoram Zague":"يورام زاغي","Youcef Atal":"يوسف عطال","Youcef Izem":"يوسف إيزم","Youcef Laouafi":"يوسف لعوافي","Younes Ebnoutalib":"يونس إبنوطالب","Youri Tielemans":"يوري تيليمانس","Yousef Abu Jalboush":"يوسف أبو جلبوش","Yousri Bouzok":"يسري بوزوق","Youssef Belammari":"يوسف بلعمري","Youssef En-Nesyri":"يوسف النصيري","Youssouf Fofana":"يوسف فوفانا","Yunus Musah":"يونس موسى","Yusuf Abdurisag":"يوسف عبد الرزاق","Yusuf Akçiçek":"يوسف آق جيجك","Yéremy Pino":"يريمي بينو","Zachary Athekame":"زاكاري أتيكامي","Zakaria Benchaâ":"زكريا بن شاعة","Zakaria Draoui":"زكرياء الدراوي","Zakaria El Ouahdi":"زكرياء الواحدي","Zakaria Naidji":"زكريا نعيجي","Zeki Çelik":"زكي شيليك","Zeno Debast":"زينو ديباست","Zineddine Belaïd":"زين الدين بلعيد","Zinedine Ferhat":"زين الدين فرحات","Zion Suzuki":"زيون سوزوكي","Zizo":"زيزو","Álex Baena":"أليكس باينا","Álex Grimaldo":"ألكس غريمالدو","Álvaro Carreras":"ألفارو كاريراس","Ângelo Gabriel":"أنجيلو غابرييل","Éder Militão":"إيدير ميليتاو","Rayan Vitor Simplício Rocha":"ريان","Estêvão Willian":"إستيفاو"};
const TEAMS_EXTRA = {"1. FC Heidenheim":"هايدنهايم","1. FC Köln":"كولن","1. FC Union Berlin":"يونيون برلين","AEK Athens":"أيك أثينا","AEK Athens FC":"أيك أثينا","Air Force SC":"القوة الجوية","Al Ain":"العين","AS FAR":"الجيش الملكي","AS Saint-Étienne":"سانت إتيان","ASO Chlef":"جمعية الشلف","AZ Alkmaar":"ألكمار","Al Ahli SFC":"الأهلي","Al Ahly SC":"الأهلي المصري","Al Ettifaq":"الاتفاق","Al Hilal Omdurman":"الهلال السوداني","Al Hilal SFC":"الهلال","Al Merrikh":"المريخ","Al Nassr FC":"النصر","Al Qadsiah":"القادسية","Al Sadd":"السد","Al Shabab":"الشباب","Al Taawoun":"التعاون","Al Wasl":"الوصل","Al-Ahli":"الأهلي","Al-Gharafa":"الغرافة","Al-Hilal":"الهلال","Al-Ittihad":"الاتحاد","Al-Nassr FC":"النصر","Al-Qadsiah":"القادسية","Al-Quwa Al-Jawiya":"القوة الجوية","Al-Shamal":"الشمال","Alavés":"ألافيس","Albania":"ألبانيا","Angers":"أنجيه","Angola":"أنغولا","Atalanta BC":"أتالانتا","Athletic":"أتلتيك بلباو","Athletic Bilbao":"أتلتيك بلباو","Atleti":"أتلتيكو مدريد","Atletico de Madrid":"أتلتيكو مدريد","Atlético de Madrid":"أتلتيكو مدريد","Augsburg":"أوغسبورغ","Auxerre":"أوكسير","BVB":"بوروسيا دورتموند","Bahrain":"البحرين","Barça":"برشلونة","Bayern":"بايرن ميونخ","Bayern München":"بايرن ميونخ","Beijing FC":"بكين غوان","Beijing Guoan":"بكين غوان","Benin":"بنين","Besiktas":"بشكتاش","Beşiktaş":"بشكتاش","Bodø/Glimt":"بودو غليمت","Bolivia":"بوليفيا","Borussia Mönchengladbach":"بوروسيا مونشنغلادباخ","Bosnia and Herzegovina":"البوسنة والهرسك","Botswana":"بوتسوانا","Brighton and Hove Albion":"برايتون","Buriram United":"بوريرام يونايتد","Burkina Faso":"بوركينا فاسو","CR Belouizdad":"شباب بلوزداد","CR Témouchent":"شباب عين تموشنت","CRB":"شباب بلوزداد","CS Constantine":"شباب قسنطينة","CS Sfaxien":"النادي الصفاقسي","CSC":"شباب قسنطينة","Cabo Verde":"الرأس الأخضر","Cagliari":"كالياري","Cape Verde":"الرأس الأخضر","Celta de Vigo":"سيلتا فيغو","China":"الصين","Club Brugge":"كلوب بروج","Como":"كومو","Como 1907":"كومو","Comoros":"جزر القمر","Cong An Ha Noi":"كونغ آن هانوي","Công An Hà Nội":"كونغ آن هانوي","Congo DR":"الكونغو الديمقراطية","Copenhagen":"كوبنهاغن","Costa Rica":"كوستاريكا","Cote d'Ivoire":"كوت ديفوار","Coventry City":"كوفنتري سيتي","Cremonese":"كريمونيزي","Curaçao":"كوراساو","Czech Republic":"التشيك","Czechia":"التشيك","Côte d'Ivoire":"كوت ديفوار","Daejeon Hana Citizen":"دايجون هانا سيتيزن","DR Congo":"الكونغو الديمقراطية","Deportivo Alavés":"ألافيس","Dinamo Zagreb":"دينامو زغرب","Dortmund":"بوروسيا دورتموند","ES Ben Aknoun":"نجم بن عكنون","ES Mostaganem":"اتحاد مستغانم","ES Setif":"وفاق سطيف","ES Sétif":"وفاق سطيف","ES Tunis":"الترجي التونسي","ESS":"وفاق سطيف","Elche":"إلتشي","Empoli":"إمبولي","Equatorial Guinea":"غينيا الاستوائية","Espanyol":"إسبانيول","Esperance Tunis":"الترجي التونسي","Espérance de Tunis":"الترجي التونسي","Esteghlal":"استقلال","FC Augsburg":"أوغسبورغ","FC Barcelona":"برشلونة","FC Bayern":"بايرن ميونخ","FC Cologne":"كولن","FC Copenhagen":"كوبنهاغن","FC Internazionale Milano":"إنتر ميلان","FC Nantes":"نانت","FC Porto":"بورتو","FC St. Pauli":"سانت باولي","FSV Mainz 05":"ماينز","Fenerbahce":"فنربخشة","Fenerbahçe SK":"فنربخشة","Feyenoord":"فاينورد","Feyenoord Rotterdam":"فاينورد","Finland":"فنلندا","Frankfurt":"آينتراخت فرانكفورت","Freiburg":"فرايبورغ","Frosinone":"فروزينوني","Gabon":"الغابون","Galatasaray SK":"غلطة سراي","Gamba Osaka":"غامبا أوساكا","Genoa":"جنوى","Georgia":"جورجيا","Gladbach":"بوروسيا مونشنغلادباخ","Greece":"اليونان","Guinea":"غينيا","Haiti":"هايتي","Hamburg":"هامبورغ","Hamburger SV":"هامبورغ","Heidenheim":"هايدنهايم","Hellas Verona":"هيلاس فيرونا","Hoffenheim":"هوفنهايم","Honduras":"هندوراس","Hull City":"هال سيتي","Hungary":"المجر","IR Iran":"إيران","Iceland":"آيسلندا","Inter Miami":"إنتر ميامي","Inter Miami CF":"إنتر ميامي","Inter Milan":"إنتر ميلان","Ipswich Town":"إيبسويتش تاون","Ireland":"أيرلندا","Ittihad":"الاتحاد","Ivory Coast":"كوت ديفوار","Jeonbuk Hyundai Motors":"جيونبوك هيونداي موتورز","Johor Darul Ta'zim":"جوهور دار التعظيم","JS El Biar":"شبيبة الأبيار","JS Kabylie":"شبيبة القبائل","JS Saoura":"شبيبة الساورة","JSK":"شبيبة القبائل","Jamaica":"جامايكا","Juventus FC":"يوفنتوس","Kairat":"كايرات","Kashima Antlers":"كاشيما أنتلرز","Kashiwa Reysol":"كاشيوا ريسول","Kenya":"كينيا","Korea Republic":"كوريا الجنوبية","Kuwait":"الكويت","Köln":"كولن","Kyoto Sanga":"كيوتو سانغا","LASK":"لاسك لينتس","LASK Linz":"لاسك لينتس","LOSC Lille":"ليل","Las Palmas":"لاس بالماس","Le Havre":"لوهافر","Lebanon":"لبنان","Lecce":"ليتشي","Leeds United":"ليدز يونايتد","Leganés":"ليغانيس","Leicester City":"ليستر سيتي","Leipzig":"لايبزيغ","Leverkusen":"باير ليفركوزن","Lille OSC":"ليل","Lorient":"لوريان","MB Rouisset":"مستقبل الرويسات","MC Alger":"مولودية الجزائر","MC El Bayadh":"مولودية البيض","MC Oran":"مولودية وهران","MCA":"مولودية الجزائر","Madagascar":"مدغشقر","Mainz":"ماينز","Mainz 05":"ماينز","Mallorca":"مايوركا","Mamelodi Sundowns":"ماميلودي صنداونز","Man Utd":"مانشستر يونايتد","Metz":"ميتز","Milan":"ميلان","Monza":"مونزا","Mouloudia Alger":"مولودية الجزائر","Mozambique":"موزمبيق","Mönchengladbach":"بوروسيا مونشنغلادباخ","NC Magra":"نجم مقرة","Neftchi":"نفتشي","New Zealand":"نيوزيلندا","Newcastle Jets":"نيوكاسل جتس","Newcastle United":"نيوكاسل يونايتد","Niger":"النيجر","Northern Ireland":"أيرلندا الشمالية","Nottm Forest":"نوتنغهام فورست","OGC Nice":"نيس","OL":"ليون","OM":"مارسيليا","Olympiacos":"أولمبياكوس","Olympique Akbou":"أولمبي أقبو","Olympique Lyon":"ليون","Olympique Lyonnais":"ليون","Olympique Marseille":"مارسيليا","Olympique de Marseille":"مارسيليا","Orlando Pirates":"أورلاندو بايرتس","P.S.G.":"باريس سان جيرمان","PSG":"باريس سان جيرمان","Pafos":"بافوس","Pakhtakor":"باختاكور","Panama":"بنما","Paradou":"نادي بارادو","Paradou AC":"نادي بارادو","Paris FC":"باريس إف سي","Paris S-G":"باريس سان جيرمان","Paris S.G.":"باريس سان جيرمان","Paris SG":"باريس سان جيرمان","Paris Saint Germain":"باريس سان جيرمان","Paris Saint-Germain":"باريس سان جيرمان","Paris Saint-Germain F.C.":"باريس سان جيرمان","Paris Saint-Germain FC":"باريس سان جيرمان","Paris St Germain":"باريس سان جيرمان","Paris St-Germain":"باريس سان جيرمان","Parma":"بارما","Pisa":"بيزا","Pyramids":"بيراميدز","Pyramids FC":"بيراميدز","El Gouna FC":"الجونة","Wadi Degla FC":"وادي دجلة","Al Ittihad Alexandria":"الاتحاد السكندري","Smouha SC":"سموحة","National Bank":"البنك الأهلي","ZED FC":"زد","Abo Qir Semad":"أبو قير للأسمدة","Al Masry SC":"المصري","Asyut Petroleum":"بترول أسيوط","Al Mokawloon Al Arab":"المقاولون العرب","Olympic El Qanah FC":"أولمبي القناة","Al Sharkeyah-ENPPI":"إنبي","Ceramica Cleopatra":"سيراميكا كليوباترا","Ghazl Al Mahalla":"غزل المحلة","Modern Sport FC":"مودرن سبورت","Tala'ea El Gaish":"طلائع الجيش","Petrojet-Suez":"بتروجيت","El Ahly":"الأهلي المصري","El Ahly SC":"الأهلي المصري","Kahrbaa Ismailia":"كهرباء الإسماعيلية","Ratchaburi":"راتشابوري","RC Lens":"لانس","RC Strasbourg":"ستراسبورغ","RCD Mallorca":"مايوركا","RS Berkane":"نهضة بركان","Racing Santander":"راسينغ سانتاندير","Raja CA":"الرجاء","Raja Casablanca":"الرجاء","Rayo Vallecano":"رايو فاليكانو","Real Madrid CF":"ريال مدريد","Real Oviedo":"ريال أوفييدو","Real Valladolid":"بلد الوليد","Red Bull Salzburg":"سالزبورغ","Rennes":"رين","Republic of Ireland":"أيرلندا","Romania":"رومانيا","Russia":"روسيا","SL Benfica":"بنفيكا","Celtic FC":"سلتيك","SSC Napoli":"نابولي","Sabah FC":"صباح","Sabah FA":"صباح","Sabah FK":"صباح","Saint-Étienne":"سانت إتيان","Sassuolo":"ساسولو","Shakhtar Donetsk":"شاختار دونيتسك","Simba SC":"سيمبا","Slavia Prague":"سلافيا براغ","Slovakia":"سلوفاكيا","Slovan Bratislava":"سلوفان براتيسلافا","Slovenia":"سلوفينيا","Southampton":"ساوثهامبتون","Sporting":"سبورتينغ لشبونة","Sporting CP":"سبورتينغ لشبونة","Sporting Lisbon":"سبورتينغ لشبونة","Spurs":"توتنهام","St. Pauli":"سانت باولي","Stade Brestois":"بريست","Stade Malien":"الملعب المالي","Stade Rennais":"رين","Strasbourg":"ستراسبورغ","Stuttgart":"شتوتغارت","Sudan":"السودان","Tanzania":"تنزانيا","Togo":"توغو","Torino":"تورينو","Torreense":"تورينسي","Tottenham Hotspur":"توتنهام","Toulouse":"تولوز","US Biskra":"اتحاد بسكرة","US Lecce":"ليتشي","USM Alger":"اتحاد العاصمة","USM Khenchela":"اتحاد خنشلة","USMA":"اتحاد العاصمة","Udinese":"أودينيزي","Uganda":"أوغندا","Union Berlin":"يونيون برلين","Union Saint-Gilloise":"يونيون سان جيلواز","Uzbekistan":"أوزبكستان","Venezia":"فينيسيا","Venezuela":"فنزويلا","Verona":"هيلاس فيرونا","VfB Stuttgart":"شتوتغارت","VfL Wolfsburg":"فولفسبورغ","Viking":"فيكينغ","Viking FK":"فيكينغ","Werder Bremen":"فيردر بريمن","West Ham United":"وست هام يونايتد","Wolfsburg":"فولفسبورغ","Wolverhampton":"وولفرهامبتون","Wolverhampton Wanderers":"وولفرهامبتون","Wydad AC":"الوداد","Wydad Casablanca":"الوداد","Yemen":"اليمن","Young Africans":"يانغ أفريكانز","Zamalek SC":"الزمالك","Zambia":"زامبيا","Zimbabwe":"زيمبابوي","Étoile du Sahel":"النجم الساحلي","ŠK Slovan Bratislava":"سلوفان براتيسلافا","El Salvador":"السلفادور","Guatemala":"غواتيمالا","Trinidad and Tobago":"ترينيداد وتوباغو","Saint Kitts and Nevis":"سانت كيتس ونيفيس","Saint Kitts Nevis":"سانت كيتس ونيفيس","Antigua and Barbuda":"أنتيغوا وباربودا","Antigua Barbuda":"أنتيغوا وباربودا","Saint Vincent and the Grenadines":"سانت فنسنت والغرينادين","Saint Vincent Grenadines":"سانت فنسنت والغرينادين","Saint Vincent":"سانت فنسنت","St Vincent and the Grenadines":"سانت فنسنت والغرينادين","St. Vincent and the Grenadines":"سانت فنسنت والغرينادين","Turks and Caicos Islands":"جزر توركس وكايكوس","Turks and Caicos":"جزر توركس وكايكوس","Turks Caicos Islands":"جزر توركس وكايكوس","Turks Caicos":"جزر توركس وكايكوس","Guyana":"غويانا","Suriname":"سورينام","Belize":"بليز","Nicaragua":"نيكاراغوا","Dominican Republic":"جمهورية الدومينيكان","Cuba":"كوبا","Bermuda":"برمودا","Barbados":"باربادوس","Grenada":"غرينادا","Saint Lucia":"سانت لوسيا","Dominica":"دومينيكا","Aruba":"أروبا","Bahamas":"جزر البهاما","Puerto Rico":"بورتوريكو","US Virgin Islands":"جزر فيرجن الأمريكية","U.S. Virgin Islands":"جزر فيرجن الأمريكية","British Virgin Islands":"جزر فيرجن البريطانية","Cayman Islands":"جزر كايمان","Anguilla":"أنغويلا","Montserrat":"مونتسيرات","Martinique":"مارتينيك","Guadeloupe":"غوادلوب","French Guiana":"غويانا الفرنسية","Sint Maarten":"سينت مارتن","Saint Martin":"سان مارتن","Bonaire":"بونير","Pakistan":"باكستان","Bangladesh":"بنغلاديش","Nepal":"نيبال","Sri Lanka":"سريلانكا","Myanmar":"ميانمار","Afghanistan":"أفغانستان","Cambodia":"كمبوديا","Laos":"لاوس","Brunei":"بروناي","Mongolia":"منغوليا","Macau":"ماكاو","Shanghai Port":"شنغهاي بورت","Taiwan":"تايوان","Maldives":"جزر المالديف","Bhutan":"بوتان","Timor Leste":"تيمور الشرقية","Timor-Leste":"تيمور الشرقية","East Timor":"تيمور الشرقية","Guam":"غوام","Fiji":"فيجي","Papua New Guinea":"بابوا غينيا الجديدة","Port FC":"بورت","Solomon Islands":"جزر سليمان","Vanuatu":"فانواتو","New Caledonia":"كاليدونيا الجديدة","Tahiti":"تاهيتي","Samoa":"ساموا","American Samoa":"ساموا الأمريكية","Tonga":"تونغا","Cook Islands":"جزر كوك","Kiribati":"كيريباتي","Tuvalu":"توفالو","Abha":"أبها","Al-Faisaly":"الفيصلي","Al Fateh":"الفتح","Al Fateh FC":"الفتح","Al-Fayha":"الفيحاء","Al Hazem":"الحزم","Al-Hazm":"الحزم","Al Khaleej":"الخليج","Al Kholood":"الخلود","Al Riyadh":"الرياض","Al Diriyah":"الدرعية","Diriyah Club":"الدرعية","Al-Diriyah":"الدرعية","Neom SC":"نيوم","NEOM":"نيوم","Al Taawon":"التعاون","Al Qadisiyah":"القادسية","Corinthians":"كورينثيانز","Santos":"سانتوس","São Paulo":"ساو باولو","Sao Paulo":"ساو باولو","Vasco da Gama":"فاسكو دا غاما","Vasco Da Gama":"فاسكو دا غاما","Grêmio":"غريميو","Gremio":"غريميو","Atlético Mineiro":"أتلتيكو مينيرو","Atletico Mineiro":"أتلتيكو مينيرو","Atlético-MG":"أتلتيكو مينيرو","Atletico-MG":"أتلتيكو مينيرو","River Plate":"ريفر بليت","Club Atlético River Plate":"ريفر بليت","Boca Juniors":"بوكا جونيورز","Club Atlético Boca Juniors":"بوكا جونيورز","Pohang Steelers":"بوهانغ ستيلرز","Racing Club":"راسينغ كلوب","Racing Club de Avellaneda":"راسينغ كلوب","Independiente":"إنديبندينتي","Club Atlético Independiente":"إنديبندينتي","San Lorenzo":"سان لورينزو","San Lorenzo de Almagro":"سان لورينزو","Vélez Sarsfield":"فيليز سارسفيلد","Barracas Central":"باراكاس سنترال","Rosario Central":"روزاريو سنترال","Instituto":"إنستيتوتو","Gimnasia LP":"خيمناسيا لابلاتا","Gimnasia La Plata":"خيمناسيا لابلاتا","Estudiantes de La Plata":"إستوديانتس","Estudiantes La Plata":"إستوديانتس","Independiente Rivadavia":"إنديبندينتي ريفادافيا","Estudiantes (RC)":"إستوديانتس ريو كوارتو","Shabab Al Ahli":"شباب الأهلي","Tractor":"تراكتور","Vissel Kobe":"فيسيل كوبي","Viktoria Plzen":"فكتوريا بلزن","Plzen":"فكتوريا بلزن","Ferencvaros":"فيرينتسفاروش","Ferencvarosi TC":"فيرينتسفاروش","Celje":"تسليه","NK Celje":"تسليه","OFI":"أوفي كريت","OFI Crete":"أوفي كريت","Sparta Praha":"سبارتا براغ","Sparta Prague":"سبارتا براغ","Egnatia":"إغناتيا","Egnatia Rrogozhinë":"إغناتيا","AGF":"آرهوس","Aarhus":"آرهوس","HNK Hajduk Split":"هايدوك سبليت","Hajduk Split":"هايدوك سبليت","RB Salzburg":"سالزبورغ","FC København":"كوبنهاغن","F.C. København":"كوبنهاغن","Ajax Amsterdam":"أياكس","Mjällby AIF":"ميالبو","Mjällby":"ميالبو","CSU Craiova":"يونيفرسيتاتيا كرايوفا","Universitatea Craiova":"يونيفرسيتاتيا كرايوفا","KuPS":"كوبس","KuPS Kuopio":"كوبس","Sint-Truidense":"سينت ترويدن","St. Truiden":"سينت ترويدن","KAA Gent":"خنت","Gent":"خنت","Red Star Belgrade":"النجم الأحمر بلغراد","FK Crvena Zvezda":"النجم الأحمر بلغراد","Crvena Zvezda":"النجم الأحمر بلغراد"}; // 2026-11-26 (pre-flight, Thu 26 Nov UEL/UECL): 33 entries — verified against Arabic Wikipedia; two by transliteration per repo convention ("CSU Craiova"/"Universitatea Craiova" -> يونيفرسيتاتيا كرايوفا, "KuPS"/"KuPS Kuopio" -> كوبس). Hoffenheim already present (هوفنهايم), no addition.
// ===== Team & player name resolution (2026-10-27, user rule "مصيري": never a wrong team/player name) =====
// Order: exact dict -> normalized alias index (accents, punctuation, FC/CF/AFC..., St/Saint, Women/U21) -> KV verified cache (t3:/p3:)
// -> English Wikipedia Arabic langlink -> Wikidata Arabic label -> Arabic Wikipedia search (phonetic check) -> Gemini press spelling (phonetic check)
// -> careful phonetic transliteration (last resort, not cached, logged to KV rev:names). Google-translate meanings are never used for names.
const NM_DROP = new Set(["fc", "cf", "afc", "sfc", "sc", "ac", "as", "ssc", "cd", "ud", "club", "de", "del", "calcio", "football", "futbol", "foot", "the", "and", "fk", "sk", "bk", "ec", "se", "cr", "1907", "estac", "fa", "kv", "vfb", "tsv", "fsv", "vfl", "spvgg", "sv", "1899", "hnk", "nk", "kaa", "tsg", "tc", "aif"]); // 2026-11-26 (pre-flight, Thu 26 Nov UEL/UECL): seven more suffix tokens of the same Sabah/KV class, each fixing a predicted 26 Nov crest miss — "1899" (feed "1899 Hoffenheim" == ESPN "TSG Hoffenheim" == FotMob "Hoffenheim"), "hnk" (feed "HNK Hajduk Split" == "Hajduk Split"), "nk" (FotMob/ESPN "NK Celje" == feed "Celje"), "kaa" (ESPN "KAA Gent" == FotMob "Gent"), "tsg" (ESPN "TSG Hoffenheim"), "tc" (feed "Ferencvarosi TC" == FotMob "Ferencváros", then alias), "aif" (feed/ESPN "Mjällby AIF" == FotMob "Mjällby"). No-collision proof over the 1,084-name known list (TEAMS + TEAMS_EXTRA): each token adds ZERO new key collisions (test-preflight-crests-2026-11-26.mjs §2). // 2026-11-20 RADICAL (Troyes FT): "ESTAC Troyes" == "Troyes" — the feed and FotMob spell the same club differently, and every teamKey comparison (dedupe, verify, crest) must agree // "and" 2026-11-15: "Bosnia and Herzegovina" == "Bosnia-Herzegovina" — one team; filler word, like "the" + "foot" (2026-11-14) // "fa" 2026-11-25 (Sabah FA/FK double KO): the Bluesky actor spells the club "Sabah FA", ESPN/FotMob spell it "Sabah FK" — "fa" was the one suffix NM_DROP missed, so the shared KO key split ("sabah fa" vs "sabah") and both paths posted. "FA" is the same class as "FK"/"FC": an organisation suffix, never identity. // "kv" 2026-11-25 (Club Brugge KV crestless, Liverpool 0-3 Brugge): the feed spells it "Club Brugge KV" but ESPN/FotMob spell it "Club Brugge" — same Sabah class, "kv" was the missing suffix, so teamKey was "brugge kv" and every crest arm missed (ESPN key + Arabic arm + FotMob bundle). // "vfb"/"tsv"/"fsv"/"vfl"/"spvgg"/"sv" 2026-11-25 (same class, German legal forms): FotMob/ESPN spell "VfB Stuttgart", "VfL Wolfsburg", "FSV Mainz 05", "TSV 1860 Munich", "SpVgg Greuther Fürth", "SV Werder Bremen", "Hamburger SV" — without these the FotMob bundle scan misses exactly like Stuttgart did. No-collision proof over the 1,084-name known list (TEAMS + TEAMS_EXTRA): each token adds ZERO new key collisions (the single "temouchent" collision is pre-existing, unrelated — "CR Témouchent" vs "Témouchent", two Arabic spellings of one town). "nv" evaluated and NOT added: no club in the known list or in FotMob/ESPN spellings uses it as a legal-form token (Dutch company suffix, not a club suffix in these feeds) — no proven need, so it stays out.
const NM_W = new Set(["women", "woman", "w", "wfc", "femenino", "feminin", "feminine", "femminile", "frauen", "ladies", "fem"]);
const nmBase = (s) => String(s || "").replace(/ø/g, "o").replace(/Ø/g, "O").replace(/æ/g, "ae").replace(/Æ/g, "Ae").replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/ı/g, "i").replace(/œ/g, "oe")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function teamKey(s) { // -> {k, women, youth}
  let w = nmBase(s).replace(/\((?:penalty|pen|w|women)\)/g, (m) => (/w/.test(m) ? " women " : " ")).replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  let women = false, youth = "";
  w = w.filter((x) => { if (NM_W.has(x)) { women = true; return false; } const u = x.match(/^u(1[5-9]|2[0-3])$/); if (u) { youth = u[1]; return false; } return true; });
  // 2026-11-20 (Bayern–Köln "1" incident): a leading "N. " numbering prefix
  // is not identity — "1. FC Köln" == "FC Köln", "1. FSV Mainz 05" ==
  // "FSV Mainz 05". Single digit + dot only: "1860 Munich" (no dot,
  // multi-digit) is untouched, and a trailing "05" ("Mainz 05") is untouched.
  if (/^\d+\.\s/.test(String(s || "")) && w.length && /^\d$/.test(w[0])) w.shift();
  w = w.map((x) => (x === "st" || x === "ste" ? "saint" : x));
  const core = w.filter((x) => !NM_DROP.has(x));
  return { k: (core.length ? core : w).join(" "), women, youth };
}
const playerKey = (s) => nmBase(s).replace(/\((?:footballer|soccer)\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean).map((x) => (x === "jr" ? "junior" : x)).join(" ");
const TEAMS_N = {};
function teamIndexAdd(k, v) { const t = teamKey(k); if (t.k && !t.women && !t.youth && !(t.k in TEAMS_N)) TEAMS_N[t.k] = v; }
for (const [k, v] of Object.entries(TEAMS)) teamIndexAdd(k, v);
for (const [k, v] of Object.entries(TEAMS_EXTRA)) { if (!(k in TEAMS)) TEAMS[k] = v; teamIndexAdd(k, v); }
for (const a of ["paris saint germain", "paris sg", "paris s g", "psg", "p s g", "paris saint germain fc", "paris st germain"]) TEAMS_N[teamKey(a).k] = "باريس سان جيرمان"; // PSG: one spelling only
const BIG_N = new Set([...BIG].map((x) => teamKey(x).k));
const isWomenTeam = (s) => teamKey(s).women;
let BIG_AR = null;
const bigTeam = (s) => { if (!s) return false; if (BIG.has(s)) return true; const t = teamKey(s); if (t.women || t.youth) return false; if (BIG_N.has(t.k)) return true;
  BIG_AR = BIG_AR || new Set([...BIG].map((x) => TEAMS[x]).filter(Boolean)); const a = teamLookup(s); return !!a && BIG_AR.has(a); };
let TEAMS_N_SIZE = 0;
function teamLookup(s) {
  s = (s || "").replace(/\s*\(penalty\)/i, "").trim();
  if (TEAMS[s]) return TEAMS[s];
  const nT = Object.keys(TEAMS).length; if (nT !== TEAMS_N_SIZE) { for (const [k, v] of Object.entries(TEAMS)) teamIndexAdd(k, v); TEAMS_N_SIZE = nT; } // TEAMS grows later (Object.assign)
  const t = teamKey(s); const base = TEAMS_N[t.k];
  if (!base) return null;
  return base + (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "");
}
const PLAYERS_N = {}, SURN = {};
for (const [k, v] of Object.entries({ ...PLAYERS_AR, ...NICK })) {
  const pk = playerKey(k); if (!pk) continue; PLAYERS_N[pk] = v;
  const w = pk.split(" "); if (w.length >= 2) { const s = w[w.length - 1]; (SURN[s] = SURN[s] || []).push({ i: w[0][0], v, full: pk }); }
}
function playerLookup(s) {
  s = (s || "").trim(); if (!s) return null;
  const pk = playerKey(s); if (PLAYERS_N[pk]) return PLAYERS_N[pk];
  const m = s.match(/^((?:[A-Z][a-z]?\.\s*)+)(.+)$/); // "K. Mbappé" -> initial + surname
  const sur = playerKey(m ? m[2] : s).split(" ").pop(); const ini = m ? nmBase(m[1])[0] : null;
  const c = (SURN[sur] || []).filter((x) => !ini || x.i === ini);
  const uniq = [...new Set(c.map((x) => x.v))];
  if (uniq.length === 1 && ini) return uniq[0]; // surname alone is never enough (Konate -> which Konate?)
  return null;
}
// names not resolved here become placeholders {{T:...}} / {{P:name@@team}} resolved by resolveCheap()
const tr = (s) => { s = (s || "").replace(/\s*\(penalty\)/i, "").trim(); const a = teamLookup(s); return a || (/[A-Za-z]/.test(s) ? `{{T:${s}}}` : s); };
const pl = (s, team = "") => { s = (s || "").trim(); const a = playerLookup(s); if (a) return a; return /[A-Za-z]/.test(s) ? `{{P:${s}@@${(team || "").replace(/\s*\(.*?\)/g, "")}}}` : s; };
// 2026-11-20 (Sétif false goal + CSC 18 Nov: both published "تبد" as the scorer):
// a goal/card whose scorer is a placeholder token ("<TBD>", "TBD", "TBC", "Unknown", "N/A")
// is a BARE alert in substance — translitName turns "TBD" into the fake name "تبد"
// (proven: translitName("<TBD>") === "تبد"), and the feed DOES emit "<TBD>" scorers
// (live review log 2026-11-16: "<TBD>" resolved via Gemini, rejected by phonOK).
// Such an event must never publish with an invented scorer; the named post follows
// (same rule as the bare-GOAL skip, 2026-11-17). Checked in toArabic's goal/card branches.
const BAD_SCORER_RE = /^(?:<)?\s*(?:TBD|TBC|TBA|UNKNOWN|N\/A|NONE|—|-|\?)\s*(?:>)?$/i;
const isBadScorer = (s) => BAD_SCORER_RE.test(String(s || "").trim());

// 2026-11-16 (radical): standard Arabic spelling of common Arabic name parts.
// translitName is the last resort; letter-by-letter mangles Arabic-origin names
// (Salah->"سالاه", Adil->"أديل", Ahmed->"أهميد"). Whole-word lookup fixes the class.
const NAME_PARTS = {"aaron":"هارون","abbas":"عباس","arab":"عرب","arabi":"عربي","abdallah":"عبد الله","abdel":"عبد","abdelaziz":"عبد العزيز","abdelkader":"عبد القادر","abdelrahman":"عبد الرحمن","abdou":"عبده","abdoulaye":"عبد الله","abdullah":"عبد الله","abou":"أبو","abu":"أبو","adam":"آدم","adel":"عادل","adil":"عادل","ahmad":"أحمد","ahmed":"أحمد","aissa":"عيسى","ali":"علي","amine":"أمين","amir":"أمير","anas":"أنس","anis":"أنيس","ayoub":"أيوب","azzedine":"عز الدين","belaid":"بلعيد","ben":"بن","bilal":"بلال","bin":"بن","brahim":"إبراهيم","din":"دين","eddine":"الدين","eddin":"الدين","el":"ال","al":"ال","hadji":"حاجي","hamza":"حمزة","hassan":"حسن","alhassan":"الحسن","houssem":"حسام","hussain":"حسين","hussein":"حسين","ibn":"ابن","ibrahim":"إبراهيم","ilyas":"إلياس","ilyes":"إلياس","ismael":"إسماعيل","ismail":"إسماعيل","karim":"كريم","khalid":"خالد","khalil":"خليل","mahmoud":"محمود","mehdi":"مهدي","mohamed":"محمد","mohammad":"محمد","mohammed":"محمد","mostafa":"مصطفى","moustapha":"مصطفى","mustafa":"مصطفى","nabil":"نبيل","nasser":"ناصر","omar":"عمر","rachid":"رشيد","said":"سعيد","saad":"سعد","salah":"صلاح","salaheldin":"صلاح الدين","salem":"سالم","sami":"سامي","sofiane":"سفيان","soufiane":"سفيان","tarek":"طارق","walid":"وليد","yacine":"ياسين","yassine":"ياسين","yousef":"يوسف","youssef":"يوسف","youcef":"يوسف","zakaria":"زكريا","zineddine":"زين الدين","zinedine":"زين الدين"};
// --- careful phonetic transliteration with Arabic football-press conventions (last resort only) ---
function translitName(q) {
  const R = [["sch", "ش"], ["tch", "تش"], ["sz", "س"], ["cz", "تش"], ["cs", "تش"], ["zs", "ج"], ["sh", "ش"], ["ch", "تش"], ["th", "ت"], ["ph", "ف"], ["kh", "خ"], ["gh", "غ"], ["dj", "ج"], ["dzh", "ج"],
    ["gn", "ني"], ["ll", "ل"], ["qu", "ك"], ["ck", "ك"], ["ou", "و"], ["oo", "و"], ["ee", "ي"], ["ea", "ي"], ["ie", "ي"], ["ei", "اي"], ["ai", "اي"], ["ay", "اي"], ["au", "او"], ["eu", "يو"], ["oe", "و"], ["ae", "ي"],
    ["a", "ا"], ["b", "ب"], ["d", "د"], ["e", "ي"], ["f", "ف"], ["g", "غ"], ["h", "ه"], ["i", "ي"], ["j", "ج"], ["k", "ك"], ["l", "ل"], ["m", "م"], ["n", "ن"], ["o", "و"], ["p", "ب"], ["q", "ك"], ["r", "ر"], ["s", "س"], ["t", "ت"], ["u", "و"], ["v", "ف"], ["w", "و"], ["x", "كس"], ["y", "ي"], ["z", "ز"]];
  const INIT = { a: "أ", e: "إ", i: "إ", o: "أو", u: "أو", y: "ي" };
  return nmBase(q).replace(/[^a-z\s'-]/g, "").split(/[\s'-]+/).filter(Boolean).map((w) => {
    if (NAME_PARTS[w]) return NAME_PARTS[w]; // 2026-11-16 (radical): known Arabic part -> standard spelling, not letter-by-letter
    let o = "", i = 0;
    if (INIT[w[0]] && !/^(ou|oo|ee|ea|ie|ei|ai|au|eu|ay)/.test(w)) { o = INIT[w[0]]; i = 1; } else if (/^(ou|au|eu)/.test(w)) { o = w[0] === "e" ? "يو" : w[0] === "o" ? "أو" : "أو"; i = 2; }
    while (i < w.length) {
      if (w[i] === "c") { o += /[eiy]/.test(w[i + 1] || "") ? "س" : "ك"; i++; continue; }
      if (w[i] === w[i - 1] && !/[aeiou]/.test(w[i])) { i++; continue; } // double consonant
      const m = R.find(([k]) => w.startsWith(k, i)); if (m) { o += m[1]; i += m[0].length; } else i++;
    }
    return o.replace(/(.)\1+/g, "$1");
  }).join(" ").replace(/ال /g, "ال"); // 2026-11-16: article joins the next word ("ال دين" -> "الدين")
}
// phonetic skeleton: compares an Arabic candidate with the Latin name (consonant classes, vowels dropped)
const SK_AR = { "ب": "B", "پ": "B", "ت": "T", "ط": "T", "ث": "T", "ج": "K", "غ": "K", "ق": "K", "ك": "K", "خ": "K", "گ": "K", "ح": "H", "ه": "", "د": "D", "ض": "D", "ذ": "D", "ر": "R", "ز": "Z", "ظ": "Z", "س": "S", "ص": "S", "ش": "S", "ف": "F", "ڤ": "F", "ل": "L", "م": "M", "ن": "N" };
const skel = (ar) => [...String(ar).replace(/^ال/, "")].map((c) => SK_AR[c] ?? "").join("").replace(/(.)\1+/g, "$1");
function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
function phonOK(latin, ar, min = 0.6) { // name-by-name similarity of consonant skeletons
  const a = skel(translitName(latin)), b = skel(ar.replace(/\s+/g, ""));
  if (!a || !b) return false;
  return 1 - lev(a, b) / Math.max(a.length, b.length) >= min;
}
const LITERAL_BAD = /القديس|المتحدة|المدينة|الغابة|قصر|الذئاب|الأسود|النسور|الحمر|الشياطين|القطط|الطيور|السيدة العجوز|الذئب|جديد/;
const cleanAr = (a) => String(a || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/ی/g, "ي").replace(/ک/g, "ك").replace(/(?<!ل)ـ/g, "").replace(/\s+/g, " ").trim();
// 2026-11-26 (sports audit, Lautaro Blanco "لۆتارو بلانكو"): non-standard-Arabic letters — Kurdish/Urdu/Persian letters that are NOT in the Arabic alphabet. The old goodAr class covered only ک گ پ چ ژ ی, so ۆ (U+06C6, Kurdish) slipped through goodAr + phonOK (the skeleton drops it) and was cached as "gemini+phonetic". A candidate containing one is REJECTED (never cached), so the name falls through to the next source — the translit last resort uses standard letters only ("لاوتارو بلانكو"). Set = the task's list (گ چ پ ژ ۆ ڤ ں) + the Kurdish vowel letters (ۅ ۇ ۈ ۉ ۊ ۋ ێ ە) + Urdu ې ے. House style already renders V as ف, so rejecting ڤ matches the dict.
const NON_ARABIC_LETTERS = /[\u063C\u063D\u063E\u06A4\u06A5\u06A6\u06A9\u06AF\u067E\u0686\u0698\u06BA\u06C5\u06C6\u06C7\u06C8\u06C9\u06CA\u06CB\u06CC\u06CD\u06CE\u06D0\u06D2\u06D5]/u; // \u063C-\u063E \u06A4 \u06A5 \u06A6 (\u06A9 \u06AF \u067E \u0686 \u0698 \u06CC = the old six) \u06BA \u06C5 \u06C6 \u06C7 \u06C8 \u06C9 \u06CA \u06CB \u06CD \u06CE \u06D0 \u06D2 \u06D5 — written as escapes so the code points are unambiguous (a literal class was mistyped once already). The set is the old six + the task list + Kurdish vowel letters + Urdu/Pashto extras.
const goodAr = (a, latin, kind) => AR(a) && !NON_ARABIC_LETTERS.test(a) && !(kind === "P" && LITERAL_BAD.test(a)) && a.split(" ").length <= Math.max(2, latin.split(/[\s-]+/).length + (kind === "T" ? 3 : 1));
async function nmReview(env, n, kind, got, how) { // newly seen names for human review (KV rev:names, newest first, max 300)
  // 2026-11-25 (crestless-cards fix): a repeat miss used to return silently, so
  // ?review=1 showed only the FIRST miss and hid every repeat (the Club Brugge KV
  // miss 20:04:09Z was the only entry while 3 goal cards went out crestless).
  // Now a repeat updates the existing entry instead: count c, last-seen t, latest
  // how/a (only when non-empty, so a later crest-miss "" never wipes a good Arabic),
  // and the entry moves back to the front (newest-first order kept). f = first seen.
  try { const k = "rev:names", L = JSON.parse((await env.STATE.get(k)) || "[]");
    const now = new Date().toISOString(), ix = L.findIndex((x) => x.n === n && x.k === kind);
    if (ix >= 0) { const x = L[ix]; x.c = (x.c || 1) + 1; x.t = now; if (got) x.a = got; if (how) x.how = how; L.splice(ix, 1); L.unshift(x); await env.STATE.put(k, JSON.stringify(L.slice(0, 300))); return; }
    L.unshift({ n, k: kind, a: got, how, t: now, f: now, c: 1 }); await env.STATE.put(k, JSON.stringify(L.slice(0, 300))); } catch {}
}
const teamLatin = (raw) => { const w = String(raw).split(/\s+/).filter((x) => { const k = nmBase(x).replace(/[^a-z0-9]/g, ""); return k && !NM_DROP.has(k) && !NM_W.has(k) && !/^u(1[5-9]|2[0-3])$/.test(k); }); return (w.length ? w : [raw]).join(" "); };
const WUA = { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } };
async function wdLabels(ids) { // Wikidata Arabic label / arwiki sitelink + description
  if (!ids.length) return {};
  const j = await (await fetch("https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels|sitelinks|descriptions&languages=ar|en&sitefilter=arwiki&ids=" + ids.join("|"), WUA)).json();
  const o = {}; for (const [q, e] of Object.entries(j.entities || {})) o[q] = { ar: cleanAr(e.sitelinks?.arwiki?.title || e.labels?.ar?.value || ""), lab: cleanAr(e.labels?.ar?.value || ""), desc: e.descriptions?.en?.value || "" };
  return o;
}
async function gemName(env, latin, kind, team) { // Gemini via service binding VOICE (kahwa-voice holds the AI Studio key)
  if (!env.VOICE || !env.VOICE_TOKEN) return "";
  const q = kind === "P" ? `Footballer: "${latin}"${team ? ` (plays for ${team})` : ""}. Give the standard Arabic sports-press spelling of this player's name as used by beIN Sports Arabic / Kooora / Arabic Wikipedia. Transliterate the sound of the name, never translate its meaning.`
    : `Football team: "${latin}". Give its standard Arabic name as used by beIN Sports Arabic / Kooora / Arabic Wikipedia (e.g. Paris Saint-Germain = باريس سان جيرمان, Manchester United = مانشستر يونايتد). Never translate words literally.`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: q + " Reply with the Arabic name only, no explanation." }] }], generationConfig: { temperature: 0 } });
  for (const m of ["gemini-3.5-flash-lite", "gemini-3.5-flash"]) {
    try {
      const r = await env.VOICE.fetch(`https://voice/raw?t=${env.VOICE_TOKEN}&m=${m}`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "kahwa-goalbot" }, body });
      if (!r.ok) continue;
      const j = await r.json(); const t = cleanAr(((j.candidates || [])[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("").split("\n")[0].replace(/["«».]/g, ""));
      if (AR(t)) {
        let a = kind === "T" ? t.replace(/^(?:نادي|فريق)\s+(?=\S)/, "") : t;
        const arabicOrigin = /\b(?:mo?hamm?e?d|ahmed|ahmad|abd|abdel|ben|bin|el|al|youssef|yousef|youcef|ibrahim|ismail|ismael|omar|ali|hassan|hussein|houssem|karim|khalil|said|saad|sofiane|soufiane|riyad|riad|yacine|yassine|amine|mehdi|nabil|rachid|zakaria|ayoub|bilal|hamza|walid|anis|ilyes|ilias|nasser|salah|mahmoud|mostafa|moustapha)\b/i.test(nmBase(latin));
        if (!arabicOrigin) a = a.replace(/ص/g, "س").replace(/ط/g, "ت").replace(/ض/g, "د").replace(/ظ/g, "ز").replace(/ح/g, "ه"); // European names: plain letters, as the Arabic press writes them
        return kind === "T" ? cleanTeamAr(a) : a;
      }
    } catch {}
  }
  return "";
}
// 2026-11-16 (Momo: Liechtenstein posted as "اتحاد ليختنشتاين لكرة القدم", Luxembourg/Kazakhstan as "منتخب ..."):
// a team name is the BARE country/club name only — no "منتخب" prefix, no federation/association name, no "لكرة القدم" suffix.
// Wikipedia/Gemini return the full official name ("منتخب لوكسمبورغ لكرة القدم", "اتحاد ليختنشتاين لكرة القدم"); strip it here so
// every path (dict, cache, wiki, Gemini) renders the same clean name on cards AND in captions.
const LR = (f) => (f ? " (\u202A" + f + "\u202C)" : ""); // 2026-11-16 (Momo: no space between "ألمانيا" and the formation) — same "(4-2-3-1)" format as the caption; the visible "(" guarantees a boundary even if the space is swallowed by RTL rendering. Hoisted to module scope 2026-11-21 so tests can lock it (was a local inside lineupRun).
function cleanTeamAr(a) {
  let s = String(a || "").trim();
  s = s.replace(/^اتحاد\s+(.+?)\s+لكرة القدم$/, "$1"); // "اتحاد ليختنشتاين لكرة القدم" -> "ليختنشتاين"
  s = s.replace(/^منتخب\s+/, ""); // "منتخب لوكسمبورغ" -> "لوكسمبورغ"
  s = s.replace(/\s+لكرة القدم$/, ""); // "لوكسمبورغ لكرة القدم" -> "لوكسمبورغ"
  s = s.replace(/^نادي\s+(?=\S)/, "");
  return s.replace(/\s+/g, " ").trim();
}
// resolve one batch of placeholders; returns {key: arabic}. Budget keeps the worker under 50 subrequests.
let NM_BUDGET = 5; // per-invocation cap on per-name network lookups (free plan: 50 subrequests per invocation); reset in scheduled()/fetch()
async function resolveNames(names, env, budget = 6) {
  const got = {}, how = {}, miss = [];
  const nmOf = (tn) => tn.slice(1).split("@@")[0].trim(), teamOf = (tn) => (tn.slice(1).split("@@")[1] || "").trim();
  const ck = (tn) => tn[0] === "P" ? (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? "p3i:" : "p3:") + playerKey(nmOf(tn).replace(/^(?:[A-Z][a-z]?\.\s*)+/, "")) + (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? "@@" + teamKey(teamOf(tn)).k : "") : "t3:" + teamKey(nmOf(tn)).k;
  for (const tn of names) {
    const d = tn[0] === "T" ? teamLookup(nmOf(tn)) : playerLookup(nmOf(tn));
    if (d) { got[tn] = d; how[tn] = "dict"; continue; }
    const c = env ? await env.STATE.get(ck(tn)) : null;
    if (c && AR(c)) { const t = teamKey(nmOf(tn)); const cc = tn[0] === "T" ? cleanTeamAr(c) : c;
      // 2026-11-20 (Sétif "تبد"): a cached name is trusted only if it still sounds like the Latin
      // name — a poisoned/stale cache entry can never again serve an invented name. Same bars as
      // step 2 (0.5 players / 0.4 teams). A failed value falls through to miss[] and is re-verified;
      // the stale entry is left in place (never served again) rather than deleted.
      const lat = tn[0] === "T" ? teamLatin(nmOf(tn)) : nmOf(tn).replace(/^(?:[A-Z][a-z]?\.\s*)+/, "");
      if (phonOK(lat, cc, tn[0] === "T" ? 0.4 : 0.5)) { got[tn] = tn[0] === "T" ? cc + (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "") : cc; how[tn] = "cache"; continue; } } // 2026-11-16: clean on read too — a bad name cached before this fix ("منتخب لوكسمبورغ", "اتحاد ليختنشتاين لكرة القدم") is repaired without waiting for the cache to expire
    miss.push(tn);
  }
  const save = (tn, a, h) => { if (tn[0] === "T") a = cleanTeamAr(a); got[tn] = a; how[tn] = h; if (env) env.STATE.put(ck(tn), a.replace(/ (?:للسيدات|تحت \d+ سنة)$/, "")); }; // 2026-11-16: clean on save so a resolved name is cached clean (no "منتخب"/"اتحاد ... لكرة القدم" ever stored)
  // 1) English Wikipedia (redirects) -> Arabic langlink / Wikidata label, one batched request
  const wq = miss.slice(0, 48).map((tn) => {
    const n = nmOf(tn).replace(/^(?:[A-Z][a-z]?\.\s*)+/, ""), t = teamKey(n);
    const base = tn[0] === "T" ? n.replace(/\s+(?:W|Women|U\d\d)$/i, "") : n;
    return { tn, latin: base, v: tn[0] === "T" ? [base, base + " F.C.", base + " FC"] : (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? [] : [base, base + " (footballer)", base + " (soccer)"]) };
  }).filter((x) => x.v.length);
  for (let c0 = 0; c0 < wq.length; c0 += 16) { const wqc = wq.slice(c0, c0 + 16); // 16 names x 3 variants <= 50 titles per request
    try {
      const j = await (await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=langlinks|pageprops&lllang=ar&lllimit=max&titles=" + encodeURIComponent(wqc.flatMap((x) => x.v).join("|")), WUA)).json();
      const map = {}; [...(j.query?.normalized || []), ...(j.query?.redirects || [])].forEach((r) => (map[r.from] = r.to));
      const pages = {}; (j.query?.pages || []).forEach((pg) => (pages[pg.title] = pg));
      const fin = (t) => { let x = t, k = 0; while (map[x] && k++ < 3) x = map[x]; return pages[x]; };
      const needWd = [];
      for (const x of wqc) for (const v of x.v) {
        const pg = fin(v); const desc = pg?.pageprops?.["wikibase-shortdesc"] || "";
        const okDesc = x.tn[0] === "P" ? /football|soccer/i.test(desc) && !/club|team/i.test(desc.replace(/footballer/i, "")) : /football|soccer|club|national team/i.test(desc);
        if (!pg || !okDesc) continue;
        let ar = cleanAr((pg.langlinks || [])[0]?.title || ""); if (x.tn[0] === "T") ar = ar.replace(/^نادي\s+(?=\S)/, "");
        if (goodAr(ar, x.latin, x.tn[0]) && phonOK(x.latin, ar, x.tn[0] === "T" ? 0.4 : 0.5)) { save(x.tn, ar, "enwiki"); break; } // 2026-11-20 "تبد": the only save path without a phonetic check — an enwiki langlink that does not sound like the Latin name is never cached
        if (pg.pageprops?.wikibase_item) { needWd.push([x, pg.pageprops.wikibase_item]); break; }
      }
      if (needWd.length) {
        const L = await wdLabels(needWd.map((y) => y[1]));
        for (const [x, q] of needWd) { let a = L[q]?.ar || ""; if (x.tn[0] === "T") a = a.replace(/^نادي\s+(?=\S)/, ""); if (goodAr(a, x.latin, x.tn[0])) save(x.tn, a, "wikidata"); }
      }
    } catch {}
  }
  // 2) per name (budget): Wikidata search with context -> Arabic Wikipedia search -> Gemini; Arabic candidates must agree phonetically with the Latin name
  for (const tn of miss.filter((x) => !got[x])) {
    const kind = tn[0], raw = nmOf(tn), latin = kind === "T" ? teamLatin(raw) : raw.replace(/^(?:[A-Z][a-z]?\.\s*)+/, ""), team = teamOf(tn);
    const ini = kind === "P" ? ((raw.match(/^([A-Z])[a-z]?\.\s*/) || [])[1] || "").toLowerCase() : "";
    if (budget <= 0 || NM_BUDGET <= 0) break;
    budget--; NM_BUDGET--;
    try { // Wikidata search
      const s = await (await fetch(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&type=item&limit=7&search=${encodeURIComponent(latin)}`, WUA)).json();
      const re = kind === "P" ? /football(?:er)?|soccer/i : /football|soccer|national .*team/i;
      const ids = (s.search || []).filter((x) => re.test(x.description || "") && (kind !== "P" || !/club|team\b/i.test((x.description || "").replace(/footballer|national team player/ig, ""))) && (kind !== "T" || !/footballer|player|coach|manager|referee|born/i.test(x.description || ""))).map((x) => x.id).slice(0, 5);
      if (ids.length) {
        const L = await wdLabels(ids); let best = "";
        const enLab = {}; for (const x of s.search || []) enLab[x.id] = x.label || "";
        for (const q of ids) { // prefer the candidate whose description mentions the team
          let a = L[q]?.ar || ""; if (kind === "T") a = a.replace(/^نادي\s+(?=\S)/, "");
          if (ini) { const tk = teamKey(team || "").k.split(" ").filter((w) => w.length > 2); // initial form: first-name initial AND club in the description, else reject
            if (nmBase(enLab[q] || "")[0] !== ini || !tk.length || !tk.some((w) => (L[q].desc || "").toLowerCase().includes(w))) continue;
            if (a.split(/\s+/).length < 2) continue; }
          if (!goodAr(a, latin, kind) || !phonOK(latin, a, kind === "T" ? 0.4 : 0.5)) continue;
          if (team && (L[q].desc || "").toLowerCase().includes(teamKey(team).k.split(" ")[0])) { best = a; break; }
          if (!best) best = a;
        }
        if (best) { save(tn, best, "wikidata-search"); continue; }
      }
    } catch {}
    if (ini) continue; // initial form not verified above: no unverifiable guesses (arwiki/Gemini) -> surname-only transliteration below
    try { // Arabic Wikipedia full-text search for the Latin spelling (Arabic articles quote the Latin name in the lead)
      const s = await (await fetch(`https://ar.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=5&srsearch=${encodeURIComponent('"' + latin + '"' + (kind === "P" ? " كرة القدم" : " نادي"))}`, WUA)).json();
      const cand = (s.query?.search || []).map((x) => cleanAr(x.title).replace(/^نادي\s+(?=\S)/, "")).find((a) => goodAr(a, latin, kind) && phonOK(latin, a, 0.65) && (kind !== "T" || a.split(/\s+/).length <= latin.split(/\s+/).length));
      if (cand) { save(tn, cand, "arwiki-search"); continue; }
    } catch {}
    const g = await gemName(env, latin, kind, team);
    if (g && goodAr(g, latin, kind) && !LITERAL_BAD.test(g) && phonOK(latin, g, kind === "T" ? 0.45 : 0.55)) { save(tn, g, "gemini+phonetic"); if (env) await nmReview(env, raw, kind, g, "gemini+phonetic"); continue; }
    if (g && env) await nmReview(env, raw, kind, g, "gemini-rejected");
  }
  // 3) last resort: careful phonetic transliteration (never cached, logged for review; next run retries the verified sources)
  for (const tn of names) if (!got[tn]) {
    const raw = nmOf(tn), t = teamKey(raw);
    got[tn] = translitName(tn[0] === "T" ? teamLatin(raw) : raw.replace(/^(?:[A-Z][a-z]?\.\s*)+/, "")) + (tn[0] === "T" ? (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "") : "");
    how[tn] = "translit"; if (env) await nmReview(env, raw, tn[0], got[tn], "translit");
  }
  return { got, how };
}

// ===== Pre-publish guard: every caption (tagify) and every overlay text (xl/cardUrl) =====
const PSG_AR = "باريس سان جيرمان";
const GUARD_FIX = [
  [/(?:نادي[\s_]+)?(?:باريس|بارس)[\s_]+(?:سانت|ساينت|سان|سينت|سنت|سان[\s_]+ت|القديس)[\s_]*[-–]?[\s_]*(?:جيرمان|جرمان|جيرمين|جرمين|غيرماين|غيرمان|جيرماين|غرمان|قيرمان|جيرمن|جرماين|جيرمانز|ژرمان)(?:[\s_]+(?:إف|اف)[\s_]+سي)?/g, PSG_AR],
  [/(?:نادي[\s_]+)?القديس[\s_]+(?:جيرمان|جرمان|جيرمين|جرمين|غيرماين)/g, PSG_AR],
  [/باريس[\s_]+(?:إس|اس)[\s_]+جي(?![\u0600-\u06FF])/g, PSG_AR],
  [/(?<![\u0600-\u06FF])بي[\s_]+(?:إس|اس)[\s_]+(?:جي)(?![\u0600-\u06FF])/g, PSG_AR],
  [/(?<![\u0600-\u06FF])مانشستر[\s_]+(?:المتحدة|يونايتيد|يونيتد)/g, "مانشستر يونايتد"], [/(?<![\u0600-\u06FF])(?:مدينة[\s_]+مانشستر|مانشستر[\s_]+(?:المدينة|ستي|سيتى))/g, "مانشستر سيتي"],
  [/(?<![\u0600-\u06FF])(نيوكاسل|وست[\s_]+هام|ليدز)[\s_]+(?:المتحدة|يونايتيد)/g, "$1 يونايتد"], [/(?<![\u0600-\u06FF])بايرن[\s_]+(?:ميونيخ|ميونيح|ميونخن|ميونيك)/g, "بايرن ميونخ"],
  [/(?<![\u0600-\u06FF])(?:أتلتيك|اتلتيكو|أتليتيكو|اتلتيك|أتلتيكو[\s_]+دي)[\s_]+مدريد/g, "أتلتيكو مدريد"], [/(?<![\u0600-\u06FF])(?:إيه|ايه|اي)[\s_]+سي[\s_]+ميلان/g, "ميلان"], [/(?<![\u0600-\u06FF])إنتر[\s_]+ميلانو/g, "إنتر ميلان"],
  [/(?<![\u0600-\u06FF])قصر[\s_]+الكريستال/g, "كريستال بالاس"], [/(?:غابة[\s_]+نوتنغهام|نوتنغهام[\s_]+(?:الغابة|فوريست))/g, "نوتنغهام فورست"], [/(?<![\u0600-\u06FF])سبورتنغ[\s_]+لشبونة/g, "سبورتينغ لشبونة"],
  [/(?<![\u0600-\u06FF])لامين[\s_]+جمال/g, "لامين يامال"], [/(?<![\u0600-\u06FF])ساينت[\s_]+(?:إتيان|ايتيان|إيتيان)/g, "سانت إتيان"], [/(?<![\u0600-\u06FF])مونشن[\s_]+غلادباخ/g, "مونشنغلادباخ"],
  [/ی/g, "ي"], [/ک/g, "ك"],
];
const TRANSLIT_EN = /سي?نيماتيك|هي?غلي?غتس|هاي[\s_]?لايت|هايلايتس|هايلايتز|هيلايتس|كومبيلايشن|[إا]كستندد|ريأكشن|برس[\s_]كونفرنس|فول[\s_]ماتش|ماتش[\s_]هايلايت/;
// 2026-11-23 (sports audit, item 2): deterministic Arabic-typo guard —
// the same list + patterns as the news worker's checkArabicTypos (keep the
// two copies in sync; the workers share no module). Two mechanisms produce
// these corruptions in LLM Arabic output: (a) BPE token-boundary gluing —
// frequency-driven subword merges ignore morpheme boundaries in Arabic
// (ACL 2026 "Orthographic Structure Matters", MorphBPE), so the model can
// emit a token merging the tail of one word with the head of the next
// ("منافسه" + "ق" -> "منافسهق"); (b) dialectal spelling leak — قائد written
// "قايد" in dialect training data. The guard is deliberately narrow
// (whole-word deny-list + two structural patterns with no valid MSA
// counter-example) so a false positive can only block one post (guard_block
// + guard:log), never corrupt one. "شاهق" is valid, so the هق rule has a
// length floor of 5 letters; the triple-letter rule also catches emphatic
// elongation ("مبروووك"), which has no place in a news post anyway.
const AR_TYPO_DENY = new Set(["منافسهق", "قايد", "العباراة"]); // attested corruptions (audit 23 Nov); "العباراة" as TEXT is a genuine misspelling of "المباراة" (the Le Mans case was an image-OCR false positive, not text)
function hasArabicTypo(t) { // -> offending word or "" — word-boundary deny-list (+ ال/و/ف/ب/ل/ك prefixes stripped) + structural patterns
  const words = String(t || "").replace(new RegExp("[" + String.fromCharCode(0x064B) + "-" + String.fromCharCode(0x0652) + "]", "g"), "").match(/[؀-ۿ]+/g) || [];
  for (const w of words) {
    const base = w.replace(/^(?:ال|و|ف|ب|ل|ك)+/, "");
    if (AR_TYPO_DENY.has(w) || AR_TYPO_DENY.has(base)) return w;
    if (w.length >= 5 && /هق$/.test(w)) return w; // glued stray ق after the ه suffix ("منافسهق"); "شاهق" (4 letters, valid) is excluded by the length floor
    if (/([؀-ۿ])\1\1/.test(w)) return w; // 3+ identical letters in a row — no valid MSA word has them
  }
  return "";
}
function guardText(s, overlay = false) { // -> {text, issues:[...], block:bool}
  if (!s) return { text: s, issues: [], block: false };
  let t = String(s);
  for (const [re, rep] of GUARD_FIX) t = t.replace(re, (...m) => { const out = typeof rep === "string" ? rep.replace(/\$1/g, m[1] || "") : rep; return /_/.test(m[0]) && !/\s/.test(m[0]) ? out.replace(/\s+/g, "_") : out; });
  t = t.replace(/باريس سان جيرمان[\s_]+(?:إف|اف)[\s_]+سي/g, PSG_AR);
  const issues = [];
  if (/\{\{[TP]:/.test(t)) issues.push("unresolved-placeholder");
  if (/القديس|ساينت|غيرماين/.test(t)) issues.push("literal-or-wrong-spelling");
  { const ty = hasArabicTypo(t); if (ty) issues.push("arabic-typo:" + ty); } // 2026-11-23 (item 2): a typo blocks the post (guard_block + guard:log) — a blocked post is recoverable, a published typo is a public error
  if (TRANSLIT_EN.test(t)) issues.push("transliterated-english");
  const latin = t.replace(/https?:\/\/\S+/g, "").replace(/(?<![\w#])#[A-Za-z][A-Za-z0-9_]*/g, (m) => (tgLatinOk(m) || /^#sport$/i.test(m) ? "" : m)).replace(/\bVAR\b/g, "").replace(/[\u202A-\u202E]/g, "");
  if (/[A-Za-z]/.test(latin)) issues.push("latin-letters");
  if (/[\u0600-\u06FF][A-Za-z]|[A-Za-z][\u0600-\u06FF]/.test(latin)) issues.push("mixed-script");
  return { text: t, issues, block: issues.length > 0 };
}
function guardImageUrl(url) { // decode Cloudinary text layers and check them
  const bad = [];
  for (const m of String(url || "").matchAll(/l_text:[^:\/]+:([^,\/]+)/g)) { let s = m[1]; try { s = decodeURIComponent(decodeURIComponent(s)); } catch { try { s = decodeURIComponent(s); } catch {} } const g = guardText(s, true); if (g.block || g.text !== s) bad.push(s.slice(0, 60)); }
  return bad;
}
// ===== Guard log (DO RADICAL 2026-11-19: batched) =====
// guardLog used to cost one S.get + one S.put per call (2 DO calls when the DO
// is up, 2 KV writes when it is down) — and it is called on every guard block
// and many error paths. Now it only buffers in memory; guardFlush (called from
// kvFlush, once per invocation) writes the whole batch as one get + one
// putBatched. A lost batch is diagnostics only — never a publish decision.
let GUARD_BUF = [];
async function guardFlush(env) {
  if (!GUARD_BUF.length) return;
  if (!env || !env.STATE || !env.STATE.putBatched) return; // GUARD-LOG RESTORE (2026-11-24): no putBatched (raw env) — do NOT splice. Keep the batch for a later flush with a wrapped env. Diagnostics must still never cost a raw KV write (KV BURN FIX 2026-11-23); keeping is free, dropping is data loss. The old code spliced FIRST and then returned here, deleting the batch forever.
  const lines = GUARD_BUF.splice(0, GUARD_BUF.length);
  // D1 PRIMARY (2026-11-26): guard lines go to the append-only guard_log table
  // (no read-modify-write race — concurrent flushes can no longer drop each
  // other's lines). On D1 failure the batch falls through to the KV array path
  // below, and a d1_fallback line is queued for the next flush (never silent).
  if (d1On(env)) { try { await d1GuardInsert(env, lines); return; } catch (e) { try { GUARD_BUF.push({ t: new Date().toISOString(), what: "d1_fallback", issues: ["d1"], text: "guard_log" }); } catch {} } }
  try {
    const L = JSON.parse((await env.STATE.get("guard:log")) || "[]");
    L.unshift(...lines);
    await env.STATE.putBatched("guard:log", JSON.stringify(L.slice(0, 100)));
  } catch { GUARD_BUF.unshift(...lines.slice(0, 50)); } // get/queue failed before any durable write: re-queue (cap 50, same as guardLog) so the next tick's flush retries instead of losing the batch. putBatched itself only queues — the durable write is flushBatched (Fix 1b).
}
async function guardLog(env, what, text, issues) { // never throws; buffered, flushed by kvFlush (one get + one putBatched per invocation, not per call)
  try { GUARD_BUF.push({ t: new Date().toISOString(), what, issues, text: String(text).slice(0, 200) }); if (GUARD_BUF.length > 50) GUARD_BUF.shift(); } catch {}
}

// ===== D1 AS PRIMARY STATE STORE (2026-11-26, PR d1-primary) =====
// Design (sections/migration.md + characteristics.md + limits.md):
//   PRIMARY: D1 (100k rows written/day, strong consistency on the primary,
//   batch() atomic, INSERT OR IGNORE + meta.changes dedupe). The publish gate
//   is ONE SQL statement — never read-then-write as two calls (two D1 calls
//   can double-post). NO BEGIN/COMMIT (D1 rejects it).
//   FALLBACK (Momo 2026-11-26 10:30 CET — "نرجعو D1 اساسي ولوكان يتوقف او
//   يخلصو ،يرجع اوتوماتيكي إلى kv"): on ANY D1 write failure the marker is
//   written to KV/DO instead — the existing STATE namespace + mcgoalidx index
//   + DO append path (PR #37) stays as the automatic emergency store. The
//   robot NEVER stops posting: if D1 AND KV both fail, the claim lives in
//   isolate memory (claimOnce's existing fail-open path) + a loud guard line.
//   This SUPERSEDES migration §5 #2's "claim-write failure -> do not post":
//   a D1 failure now degrades to KV, never to a skipped post.
//   READ PATH: D1 first, then KV/DO — a marker written to KV during a D1
//   outage MUST be seen, or the goal re-posts. KV's ~60s eventual consistency
//   is the known cost of the fallback read; the D1 claim is the real guard.
//   RECONCILER: d1Reconcile (called from kvFlushInner every invocation)
//   copies KV-fallback markers (raw-KV list d1:fb) back into D1 with
//   INSERT OR IGNORE once D1 answers again, then clears the list. Fallback
//   entries expire on their 24h TTL if D1 never comes back.
//   GUARD: D1 paths are active ONLY when the binding exists AND the
//   D1_PRIMARY flip is "true" (d1On). With no binding / flip off, every
//   function below is a no-op and the existing KV/DO path runs byte-identical
//   — so this PR is safely deployable BEFORE the database exists.
//   BUDGET: batch() counts as ONE D1 query (50/invocation Free); all marker
//   writes are one batch per event, reads are PK lookups, cleanup is hourly.
//   withSession("first-primary") forces dedupe reads onto the primary (a
//   no-op today — read replication is NOT enabled — and skipped when the
//   binding has no withSession). The DO stays as the atomic guard/serialiser
//   during dual-write and retires only after 7 clean days post-cutover
//   (separate step-4 PR). tick:lock stays DO-only (migration §6 Q3).
//   TTL: expires_at + `AND expires_at > now` on EVERY read (correctness) +
//   hourly chunked DELETE (hygiene). A missing expiry predicate is the top
//   storage risk — never omit it.
// Tables (d1-schema.sql, applied at DB creation, NOT by the worker): claims,
// posted_goals, round_posts, guard_log, mc_matches. Counters/caches/KV_ONLY
// keys, fo:pending, manual:ft list, quota and last:<actor> stay in KV/DO.
const d1On = (env) => !!(env && env.DB && env.D1_PRIMARY === "true");
const d1db = (env) => { const db = env && env.DB; if (!db) return null; try { return typeof db.withSession === "function" ? db.withSession("first-primary") : db; } catch { return db; } };
async function d1Run(env, sql, params) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.prepare(sql).bind(...(params || [])).run(); }
async function d1All(env, sql, params) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.prepare(sql).bind(...(params || [])).all(); }
async function d1First(env, sql, params) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.prepare(sql).bind(...(params || [])).first(); }
async function d1Batch(env, stmts) { const db = d1db(env); if (!db) throw new Error("d1: no binding"); return db.batch(stmts.map(([sql, params]) => db.prepare(sql).bind(...(params || [])))); }
// Atomic claim: DELETE the expired row for this key (if any) + INSERT OR IGNORE,
// in ONE batch() call (atomic on the single-writer primary). Winner = the INSERT
// changed 1 row. Two racing claims: exactly one sees changes === 1.
// Returns true (won) / false (already live). Throws on any D1 error.
async function d1ClaimOne(env, key, ttlSec = 43200, value = "1") {
  const now = Date.now(), exp = now + Math.max(60, ttlSec) * 1000;
  const res = await d1Batch(env, [
    ["DELETE FROM claims WHERE key = ? AND expires_at <= ?", [key, now]],
    ["INSERT OR IGNORE INTO claims(key, value, created_at, expires_at) VALUES(?, ?, ?, ?)", [key, String(value), now, exp]],
  ]);
  const ins = res && res[1];
  return !!(ins && ins.meta && ins.meta.changes === 1);
}
async function d1ClaimMany(env, items) { // same atomic claim for N keys; ≤20 keys/batch (2 stmts/key, ≤40 stmts/batch). Returns booleans aligned with items. Throws on D1 error.
  const list = (items || []).map((it) => (typeof it === "string" ? { k: it, ttl: 43200, v: "1" } : it));
  const out = [];
  for (let i = 0; i < list.length; i += 20) {
    const chunk = list.slice(i, i + 20), stmts = [], now = Date.now();
    for (const it of chunk) { stmts.push(["DELETE FROM claims WHERE key = ? AND expires_at <= ?", [it.k, now]]); stmts.push(["INSERT OR IGNORE INTO claims(key, value, created_at, expires_at) VALUES(?, ?, ?, ?)", [it.k, String(it.v ?? "1"), now, now + Math.max(60, it.ttl || 43200) * 1000]]); }
    const res = await d1Batch(env, stmts);
    for (let j = 0; j < chunk.length; j++) { const ins = res && res[j * 2 + 1]; out.push(!!(ins && ins.meta && ins.meta.changes === 1)); }
  }
  return out;
}
async function d1Unclaim(env, key) { try { await d1Run(env, "DELETE FROM claims WHERE key = ?", [key]); } catch {} } // best-effort release (mirrors the DO release in unclaim)
// Marker write for a non-goal marker (mcft:/mcred:/manual:ft:): DELETE expired +
// INSERT OR IGNORE + extend a live (short) claim row to the marker TTL, one batch.
// Idempotent; returns true on success. Throws on D1 error.
async function d1MarkClaim(env, key, ttlSec = 86400) {
  const now = Date.now(), exp = now + Math.max(60, ttlSec) * 1000;
  await d1Batch(env, [
    ["DELETE FROM claims WHERE key = ? AND expires_at <= ?", [key, now]],
    ["INSERT OR IGNORE INTO claims(key, value, created_at, expires_at) VALUES(?, '1', ?, ?)", [key, now, exp]],
    ["UPDATE claims SET expires_at = ? WHERE key = ? AND expires_at < ?", [exp, key, exp]],
  ]);
  return true;
}
// Mark a posted goal in D1: claims marker row + posted_goals index row, one batch.
// Idempotent (INSERT OR IGNORE). Returns true on success. Throws on D1 error.
async function d1MarkGoal(env, key, ttlSec = 86400) {
  const p = mcGoalKeyParts(key); if (!p) return false;
  const now = Date.now(), exp = now + Math.max(60, ttlSec) * 1000;
  await d1Batch(env, [
    ["DELETE FROM claims WHERE key = ? AND expires_at <= ?", [key, now]],
    ["INSERT OR IGNORE INTO claims(key, value, created_at, expires_at) VALUES(?, '1', ?, ?)", [key, now, exp]],
    ["UPDATE claims SET expires_at = ? WHERE key = ? AND expires_at < ?", [exp, key, exp]],
    ["DELETE FROM posted_goals WHERE fm_id = ? AND min_raw = ? AND team_key = ? AND pk = ? AND expires_at <= ?", [p.fmId, p.min, p.teamK, p.pk, now]],
    ["INSERT OR IGNORE INTO posted_goals(fm_id, min_raw, min_true, team_key, pk, posted_at, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?)", [p.fmId, p.min, goalMin(p.min), p.teamK, p.pk, now, exp]],
  ]);
  return true;
}
async function d1ClaimGet(env, key) { // live claim value or null; throws on D1 error
  const row = await d1First(env, "SELECT value FROM claims WHERE key = ? AND expires_at > ?", [key, Date.now()]);
  return row ? row.value : null;
}
async function d1PostedTriples(env, fmId) { // live [[min_raw, team_key, pk]] for a match; throws on D1 error
  const r = await d1All(env, "SELECT min_raw, team_key, pk FROM posted_goals WHERE fm_id = ? AND expires_at > ?", [fmId, Date.now()]);
  return ((r && r.results) || []).map((x) => [x.min_raw, x.team_key, x.pk]);
}
async function d1PostedTriplesAll(env, fmId) { // union of D1 posted_goals + DO/KV mcgoalidx: triples (exact-triple dedupe); never throws. The KV side is what makes a D1-outage marker visible.
  const out = [], seen = new Set();
  const push = (t) => { if (Array.isArray(t) && t.length >= 3) { const k = t[0] + "|" + t[1] + "|" + t[2]; if (!seen.has(k)) { seen.add(k); out.push([t[0], t[1], t[2]]); } } };
  if (d1On(env)) { try { for (const t of await d1PostedTriples(env, fmId)) push(t); } catch (e) { try { await guardLog(env, "d1_read_fail", "posted_goals fm=" + fmId, ["d1"]); } catch {} } }
  try { const idx = await env.STATE.get(`mcgoalidx:${fmId}`); if (idx) { const p = JSON.parse(idx); if (Array.isArray(p)) for (const t of p) push(t); } } catch {}
  return out;
}
async function d1ClaimGetAny(env, key) { // D1 claim value, else DO/KV value, else null; never throws
  if (d1On(env)) { try { const v = await d1ClaimGet(env, key); if (v != null) return v; } catch {} }
  try { return await env.STATE.get(key); } catch { return null; }
}
async function d1RoundGet(env, comp, zone, roundNo, kind) { // round_posts row or null; throws on D1 error
  return d1First(env, "SELECT sig, settled_at FROM round_posts WHERE comp = ? AND zone = ? AND round_no = ? AND kind = ? AND expires_at > ?", [comp, zone || "", roundNo, kind, Date.now()]);
}
async function d1RoundPut(env, comp, zone, roundNo, kind, sig, settledAt, ttlSec) { // snap = upsert (INSERT OR REPLACE); round = INSERT OR IGNORE (never overwrite a posted round). Returns true. Throws on D1 error.
  const now = Date.now();
  if (kind === "snap") await d1Run(env, "INSERT OR REPLACE INTO round_posts(comp, zone, round_no, kind, sig, settled_at, posted_at, expires_at) VALUES(?, ?, ?, 'snap', ?, ?, ?, ?)", [comp, zone || "", roundNo, sig || null, settledAt || null, now, now + Math.max(60, ttlSec || 604800) * 1000]);
  else await d1Batch(env, [
    ["DELETE FROM round_posts WHERE comp = ? AND zone = ? AND round_no = ? AND kind = 'round' AND expires_at <= ?", [comp, zone || "", roundNo, now]],
    ["INSERT OR IGNORE INTO round_posts(comp, zone, round_no, kind, sig, settled_at, posted_at, expires_at) VALUES(?, ?, ?, 'round', NULL, NULL, ?, ?)", [comp, zone || "", roundNo, now, now + Math.max(60, ttlSec || 2592000) * 1000]],
  ]);
  return true;
}
async function d1RoundPutSafe(env, comp, suf, roundNo, kind, sig, settledAt) { // never throws; a D1 failure logs d1_fallback and the DO/KV write (done by the caller) is the emergency store
  if (!d1On(env)) return;
  try { await d1RoundPut(env, comp, (suf || "").replace(/^:/, ""), roundNo, kind, sig, settledAt); } catch (e) { try { await guardLog(env, "d1_fallback", "round_put " + comp + " r" + roundNo, ["d1"]); } catch {} }
}
async function d1SnapGet(env, comp, suf, roundNo) { // {rnd, sig, t} or null; never throws
  if (!d1On(env)) return null;
  try { const row = await d1RoundGet(env, comp, (suf || "").replace(/^:/, ""), roundNo, "snap"); if (!row) return null; return { rnd: roundNo, sig: row.sig, t: row.settled_at }; } catch { return null; }
}
async function d1RoundPosted(env, comp, suf, roundNo) { // true = round already posted. Never throws. D1 first, then KV; FAIL-CLOSED (skip the standings post) only when D1 AND KV both fail to answer.
  const zone = (suf || "").replace(/^:/, ""), rk = `st:round:${comp}${suf || ""}:${roundNo}`;
  if (d1On(env)) {
    let d1err = false;
    try { if (await d1RoundGet(env, comp, zone, roundNo, "round")) return true; } catch { d1err = true; }
    try { if (await env.STATE.get(rk)) return true; } catch (e) { if (d1err) { try { await guardLog(env, "d1_read_fail", "round_posts " + comp + " r" + roundNo + " skipped=1", ["d1"]); } catch {} return true; } }
    return false;
  }
  try { return !!(await env.STATE.get(rk)); } catch { return false; }
}
async function d1GuardInsert(env, lines) { // append guard lines to guard_log, chunked ≤40/batch; throws on D1 error
  for (let i = 0; i < lines.length; i += 40) {
    const chunk = lines.slice(i, i + 40);
    await d1Batch(env, chunk.map((L) => ["INSERT INTO guard_log(ts, what, text, issues) VALUES(?, ?, ?, ?)", [Date.parse(L.t) || Date.now(), String(L.what || ""), String(L.text || "").slice(0, 200), JSON.stringify(L.issues || [])]]));
  }
  return true;
}
async function d1GuardRead(env, limit = 100) { // newest-first guard lines from D1; throws on D1 error
  const r = await d1All(env, "SELECT ts, what, text, issues FROM guard_log ORDER BY ts DESC LIMIT ?", [limit]);
  return ((r && r.results) || []).map((x) => ({ t: new Date(x.ts).toISOString(), what: x.what, text: x.text, issues: (() => { try { return JSON.parse(x.issues || "[]"); } catch { return []; } })() }));
}
// ---- KV fallback list + reconciler (Momo 2026-11-26 10:30 CET) ----
const D1_FB_KEY = "d1:fb"; // raw-KV list of D1 writes that fell back to KV/DO during an outage, [{k, v, exp, goal?}]. Cap 200, oldest dropped. The reconciler replays them into D1 (INSERT OR IGNORE). Never enumerated with list() — one key, one get.
const d1RawKv = (env) => (env && env.STATE && env.STATE.raw) || (env && env.STATE) || null;
async function d1FbAdd(env, entry) { try { const raw = d1RawKv(env); if (!raw || typeof raw.get !== "function" || typeof raw.put !== "function") return; let arr = []; try { arr = JSON.parse((await raw.get(D1_FB_KEY)) || "[]"); if (!Array.isArray(arr)) arr = []; } catch {} if (!arr.some((e) => e && e.k === entry.k)) arr.push(entry); await raw.put(D1_FB_KEY, JSON.stringify(arr.slice(-200)), { expirationTtl: 86400 }); } catch {} }
async function d1FbList(env) { try { const raw = d1RawKv(env); if (!raw || typeof raw.get !== "function") return []; const arr = JSON.parse((await raw.get(D1_FB_KEY)) || "[]"); return Array.isArray(arr) ? arr : []; } catch { return []; } }
async function d1FbClear(env) { try { const raw = d1RawKv(env); if (raw && typeof raw.delete === "function") await raw.delete(D1_FB_KEY); } catch {} }
async function d1NoteFallback(env, kind, key, ttlSec, value, isGoal) { // record a D1 write that fell back to KV/DO: guard-log d1_fallback + reconciler queue. Never throws. The fallback entry carries an ABSOLUTE expiry (no extension past the original TTL).
  try { D1_FB_DIRTY = true; await guardLog(env, "d1_fallback", kind + " " + key, ["d1"]); } catch {}
  try { await d1FbAdd(env, { k: key, v: String(value ?? "1"), exp: Date.now() + Math.max(60, ttlSec || 86400) * 1000, ...(isGoal ? { goal: 1 } : {}) }); } catch {}
}
let D1_FB_CHECK_AT = 0, D1_FB_DIRTY = false; // D1_FB_DIRTY: this isolate fell back to KV (reconcile on the next flush); the 10-min throttle covers other isolates
async function d1Reconcile(env) { // copy KV-fallback markers back into D1 (INSERT OR IGNORE, idempotent); never throws. Returns #replayed. A still-down D1 leaves the list for the next attempt; expired entries are dropped, not replayed.
  try {
    if (!d1On(env)) return 0;
    const now = Date.now();
    if (!D1_FB_DIRTY && now - D1_FB_CHECK_AT < 600e3) return 0;
    D1_FB_CHECK_AT = now;
    const list = await d1FbList(env);
    if (!list.length) { D1_FB_DIRTY = false; return 0; }
    await d1First(env, "SELECT 1 AS one", []); // probe: D1 must answer before we replay
    const stmts = [];
    for (const e of list) {
      if (!e || !e.k || !e.exp || e.exp <= Date.now()) continue;
      stmts.push(["DELETE FROM claims WHERE key = ? AND expires_at <= ?", [e.k, Date.now()]]);
      stmts.push(["INSERT OR IGNORE INTO claims(key, value, created_at, expires_at) VALUES(?, ?, ?, ?)", [e.k, String(e.v ?? "1"), Date.now(), e.exp]]);
      if (e.goal) { const p = mcGoalKeyParts(e.k); if (p) { stmts.push(["DELETE FROM posted_goals WHERE fm_id = ? AND min_raw = ? AND team_key = ? AND pk = ? AND expires_at <= ?", [p.fmId, p.min, p.teamK, p.pk, Date.now()]]); stmts.push(["INSERT OR IGNORE INTO posted_goals(fm_id, min_raw, min_true, team_key, pk, posted_at, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?)", [p.fmId, p.min, goalMin(p.min), p.teamK, p.pk, Date.now(), e.exp]]); } }
    }
    for (let i = 0; i < stmts.length; i += 40) await d1Batch(env, stmts.slice(i, i + 40));
    await d1FbClear(env); D1_FB_DIRTY = false;
    await guardLog(env, "d1_recovered", `reconciled ${list.length} KV-fallback markers into D1`, ["d1"]);
    return list.length;
  } catch { return 0; }
}
let D1_CLEANUP_AT = 0;
async function d1Cleanup(env) { // hourly hygiene: chunked DELETEs of expired rows + 30-day retention for guard_log / posted_fixtures / phantom_flags / blocked_fixtures (DESIGN §7.2) + the guard_log newest-500 cap as a volume backstop (tested by test-d1-primary). Never throws. Correctness never depends on this (every read carries expires_at > now); a failed cleanup only logs.
  try {
    if (!d1On(env)) return;
    if (Date.now() - D1_CLEANUP_AT < 3600e3) return; // at most once/hour per isolate
    D1_CLEANUP_AT = Date.now();
    const past = Date.now();
    await d1Run(env, "DELETE FROM claims WHERE expires_at < ? LIMIT 500", [past]);
    await d1Run(env, "DELETE FROM posted_goals WHERE expires_at < ? LIMIT 500", [past]);
    await d1Run(env, "DELETE FROM round_posts WHERE expires_at < ? LIMIT 500", [past]);
    await d1Run(env, "DELETE FROM mc_matches WHERE expires_at < ? LIMIT 500", [past]);
    const monthAgo = past - 30 * 86400000;
    await d1Run(env, "DELETE FROM guard_log WHERE ts < ?", [monthAgo]);
    await d1Run(env, "DELETE FROM posted_fixtures WHERE created_at < ?", [monthAgo]);
    await d1Run(env, "DELETE FROM phantom_flags WHERE created_at < ?", [monthAgo]);
    await d1Run(env, "DELETE FROM blocked_fixtures WHERE created_at < ?", [monthAgo]);
    await d1Run(env, "DELETE FROM guard_log WHERE id NOT IN (SELECT id FROM guard_log ORDER BY ts DESC LIMIT 500)", []); // the 500-row cap stays as a volume backstop (tested by test-d1-primary) alongside the 30-day retention above
  } catch (e) { try { await guardLog(env, "d1_cleanup_fail", String((e && e.message) || e).slice(0, 80), ["d1"]); } catch {} }
}
// Backfill: enumerate the DO's kc: rows (kc_list op, paginated) and INSERT OR IGNORE
// them into D1. Idempotent — safe to re-run. Runs via GET /?d1backfill=1&t=<BULLETIN_TOKEN>,
// one page per request (cursor = last DO key); returns {done, next, inserted, tables}.
// Source of truth is the DO (truth since 27 Oct); KV is not enumerated.
// Legacy st:<comp>:<day> keys are SKIPPED (no round number in the key — the runtime
// seal check for them stays as-is). tick:lock and ko: state-machine keys stay in DO.
async function d1Backfill(env, cursor) {
  const out = { done: false, next: "", inserted: 0, tables: { claims: 0, posted_goals: 0, round_posts: 0, guard_log: 0, mc_matches: 0 } };
  if (!d1On(env)) { out.err = "d1_off"; return out; }
  let r;
  try { r = await quotaDO(env, { op: "kc_list", prefix: "kc:", limit: 500, startAfter: cursor || undefined }); } catch (e) { out.err = String((e && e.message) || e).slice(0, 80); return out; }
  const entries = (r && r.entries) || [];
  const now = Date.now();
  const stmts = []; // [sql, params, table] — tag tracks inserted counts per table
  const claimExp = (e) => (e && e > now ? e : now + 86400e3);
  const pushClaim = (key, v, expMs) => { stmts.push(["DELETE FROM claims WHERE key = ? AND expires_at <= ?", [key, now], "claims"]); stmts.push(["INSERT OR IGNORE INTO claims(key, value, created_at, expires_at) VALUES(?, ?, ?, ?)", [key, String(v ?? "1"), now, expMs], "claims"]); };
  for (const e of entries) {
    const k = String(e.k || "").replace(/^kc:/, ""); if (!k) continue;
    if (k === "guard:log") { let arr = []; try { arr = JSON.parse(e.v || "[]"); } catch {} for (const L of arr) { if (!L || !L.what) continue; stmts.push(["INSERT INTO guard_log(ts, what, text, issues) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM guard_log WHERE ts = ? AND what = ? AND text = ?)", [Date.parse(L.t) || now, String(L.what), String(L.text || "").slice(0, 200), JSON.stringify(L.issues || []), Date.parse(L.t) || now, String(L.what), String(L.text || "").slice(0, 200)], "guard_log"]); } continue; }
    if (k.startsWith("mcgoalidx:")) { let arr = []; try { arr = JSON.parse(e.v || "[]"); } catch {} const fmId = k.slice("mcgoalidx:".length), exp = claimExp(e.e); for (const t of arr) { if (!Array.isArray(t) || t.length < 3) continue; stmts.push(["DELETE FROM posted_goals WHERE fm_id = ? AND min_raw = ? AND team_key = ? AND pk = ? AND expires_at <= ?", [fmId, String(t[0]), String(t[1]), String(t[2]), now], "posted_goals"]); stmts.push(["INSERT OR IGNORE INTO posted_goals(fm_id, min_raw, min_true, team_key, pk, posted_at, expires_at) VALUES(?, ?, ?, ?, ?, ?, ?)", [fmId, String(t[0]), goalMin(String(t[0])), String(t[1]), String(t[2]), now, exp], "posted_goals"]); } continue; }
    if (k.startsWith("st:round:")) { const rest = k.slice("st:round:".length).split(":"); const rnd = parseInt(rest[rest.length - 1], 10); if (Number.isNaN(rnd)) continue; const zone = rest.length > 2 ? rest[rest.length - 2] : "", comp = rest.slice(0, rest.length - (rest.length > 2 ? 2 : 1)).join(":"); stmts.push(["INSERT OR IGNORE INTO round_posts(comp, zone, round_no, kind, sig, settled_at, posted_at, expires_at) VALUES(?, ?, ?, 'round', NULL, NULL, ?, ?)", [comp, zone, rnd, now, claimExp(e.e) === now + 86400e3 ? now + 2592000e3 : e.e], "round_posts"]); continue; }
    if (k.startsWith("st:snap:")) { let snap = null; try { snap = JSON.parse(e.v || "{}"); } catch {} if (!snap || snap.rnd == null) continue; const rest = k.slice("st:snap:".length).split(":"); const zone = rest.length > 1 ? rest[rest.length - 1] : "", comp = rest.slice(0, rest.length - (rest.length > 1 ? 1 : 0)).join(":"); stmts.push(["INSERT OR IGNORE INTO round_posts(comp, zone, round_no, kind, sig, settled_at, posted_at, expires_at) VALUES(?, ?, ?, 'snap', ?, ?, ?, ?)", [comp, zone, +snap.rnd, snap.sig || null, snap.t || null, now, e.e && e.e > now ? e.e : now + 604800e3], "round_posts"]); continue; }
    if (k.startsWith("mc:") || k.startsWith("mcday:")) {
      const recs = [];
      if (k.startsWith("mc:")) { try { const rec = JSON.parse(e.v || "null"); if (rec && rec.espnId) recs.push(rec); } catch {} }
      else { try { const arr = JSON.parse(e.v || "[]"); if (Array.isArray(arr)) for (const rec of arr) if (rec && rec.espnId) recs.push(rec); } catch {} }
      for (const rec of recs) { const day = rec.day || k.split(":")[1] || ""; stmts.push(["INSERT OR REPLACE INTO mc_matches(day, espn_id, fm_id, payload, expires_at) VALUES(?, ?, ?, ?, ?)", [day, rec.espnId, rec.fmId || "", JSON.stringify(rec), claimExp(e.e)], "mc_matches"]); }
      continue;
    }
    if (/^(ev:|mcgoal:|mcft:|mcred:|mccorr:|manual:ft:|ko:shared:|ko:fire:|pub:)/.test(k)) { pushClaim(k, e.v, claimExp(e.e)); continue; }
    // everything else stays in KV/DO (counters, caches, ko: state machine, tick:lock, KV_ONLY)
  }
  for (let i = 0; i < stmts.length; i += 40) {
    const chunk = stmts.slice(i, i + 40);
    const res = await d1Batch(env, chunk.map(([s, p]) => [s, p]));
    chunk.forEach(([s, p, tag], j) => { const ch = res && res[j] && res[j].meta && res[j].meta.changes; if (ch) { out.inserted += ch; if (tag === "claims") out.tables.claims += ch; else if (tag === "posted_goals") out.tables.posted_goals += ch; else if (tag === "round_posts") out.tables.round_posts += ch; else if (tag === "guard_log") out.tables.guard_log += ch; else if (tag === "mc_matches") out.tables.mc_matches += ch; } });
  }
  out.done = entries.length < 500;
  out.next = out.done ? "" : (entries.length ? String(entries[entries.length - 1].k || "") : "");
  return out;
}


async function gtx(q) {
  const tries = [
    async () => { const r = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ar&dt=t&q=" + encodeURIComponent(q), { headers: { "user-agent": "Mozilla/5.0" } }); const j = await r.json(); return (j[0] || []).map((x) => x[0]).join("").trim(); },
    async () => { const r = await fetch("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=ar&q=" + encodeURIComponent(q), { headers: { "user-agent": "Mozilla/5.0" } }); const j = await r.json(); const v = Array.isArray(j) ? (Array.isArray(j[0]) ? j[0][0] : j[0]) : (j.sentences || []).map((x) => x.trans).join(""); return String(v || "").trim(); },
    async () => { const r = await fetch("https://api.mymemory.translated.net/get?langpair=en|ar&q=" + encodeURIComponent(q)); const j = await r.json(); return (j.responseData?.translatedText || "").trim(); },
  ];
  for (const t of tries) { try { const a = await t(); if (AR(a)) return a; } catch {} }
  return translit(q);
}
function translit(q) { // last resort: never leave Latin letters in a post
  const map = [["sch","ش"],["sh","ش"],["ch","تش"],["th","ث"],["ph","ف"],["kh","خ"],["gh","غ"],["ou","و"],["oo","و"],["ee","ي"],["qu","ك"],["a","ا"],["b","ب"],["c","ك"],["d","د"],["e","ي"],["f","ف"],["g","غ"],["h","ه"],["i","ي"],["j","ج"],["k","ك"],["l","ل"],["m","م"],["n","ن"],["o","و"],["p","ب"],["q","ك"],["r","ر"],["s","س"],["t","ت"],["u","و"],["v","ف"],["w","و"],["x","كس"],["y","ي"],["z","ز"]];
  return q.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/\s+/).map((w) => { let o = "", i = 0; while (i < w.length) { const m = map.find(([k]) => w.startsWith(k, i)); if (m) { o += (i > 0 && m[1] === "ا" && false) ? "" : m[1]; i += m[0].length; } else i++; } return o; }).join(" ");
}
async function wpage(t) {
  const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=langlinks|pageprops&lllang=ar&titles=" + encodeURIComponent(t), { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } });
  return Object.values((await r.json()).query?.pages || {})[0] || {};
}
async function wiki(full, team = "") { // common name of a footballer via English Wikipedia (redirects, then search)
  const n = full.replace(/^(?:[A-Z][a-z]?\.\s*)+/, "").trim();
  const sur = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[\s-]+/).pop();
  try {
    let p = n.includes(" ") && n === full ? await wpage(n) : { missing: "" };
    if ("missing" in p || !/football|soccer/i.test(p.pageprops?.["wikibase-shortdesc"] || "")) {
      const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=1&srsearch=" + encodeURIComponent(n + " footballer " + team), { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } });
      const t = (await r.json()).query?.search?.[0]?.title; const tt = (t || "").replace(/\s*\(.*?\)/g, ""), words = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[\s-]+/);
      if (!t || !words(n).includes(sur(tt))) return null;
      const ini = full.match(/^([A-Z])[a-z]?\./); if (ini && tt[0] !== ini[1]) return null;
      p = await wpage(t);
    }
    const desc = p.pageprops?.["wikibase-shortdesc"] || "";
    if (!/football|soccer/i.test(desc) || "disambiguation" in (p.pageprops || {})) return null;
    const en = (p.title || "").replace(/\s*\(.*?\)\s*/g, "").trim();
    let ar = ((p.langlinks || [])[0]?.["*"] || "").replace(/\s*\(.*?\)\s*/g, "").trim();
    if (!ar || ar.split(/\s+/).length > en.split(/\s+/).length) ar = await gtx(en);
    return AR(ar) ? ar : null;
  } catch {}
  return null;
}
async function resolve(txt, env) { return resolveCheap(txt, env); } // single verified name pipeline (2026-10-27)

// Dotted fragments inside team names ("1.", "St.", "U.S.", "P.S.G.") end with
// ". " too — a ". " is a sentence boundary only if the token before the dot
// is not such a fragment. A digit token counts only at the start of the team
// segment ("1. FC …" prefix, never "Mainz 05." — the trailing number).
const TEAM_DOT_FRAG = /^(?:[A-Z][a-z]?|[A-Za-z](?:\.[A-Za-z])+)$/;
function sentDot(s, from = 0) { // index of the first REAL ". " at/after `from`, or -1
  let i = s.indexOf(". ", from);
  while (i >= 0) {
    const m = s.slice(0, i).match(/[A-Za-z0-9À-ÿ.]+$/);
    const tok = m ? m[0] : "", start = i - tok.length;
    const atSegStart = start === 0 || /—\s$/.test(s.slice(0, start)) || /for\s$/.test(s.slice(0, start)) || /\. $/.test(s.slice(0, start));
    if (TEAM_DOT_FRAG.test(tok) || (/^\d+$/.test(tok) && atSegStart)) { i = s.indexOf(". ", i + 1); continue; }
    return i;
  }
  return -1;
}
const lastSentDot = (s) => { let last = -1, i = sentDot(s, 0); while (i >= 0) { last = i; i = sentDot(s, i + 1); } return last; };
// "... Home 1–0 Away. [(agg x–y)] [Assist: N.] League" -> {home, hs, as, away, league}
function parseScore(text) {
  const m = text.match(/(\d+)–(\d+)/);
  if (!m) return null;
  const before = text.slice(0, m.index).trimEnd();
  const cut = Math.max(lastSentDot(before), before.lastIndexOf("— "));
  const home = before.slice(cut + 2).trim();
  let after = text.slice(m.index + m[0].length).trimStart();
  const dot = sentDot(after);
  if (dot < 0) return null;
  const away = after.slice(0, dot).trim();
  let rest = after.slice(dot + 2).replace(/^\(agg [^)]*\)\s*/, "").replace(/^[^.]*on agg\.\s*/, "").replace(/^Assist: (?:[A-Z][a-z]?\. )*[^.]*\.\s*/, "");
  const league = rest.split("\n")[0].replace(/\.\s*$/, "").trim();
  return { home, hs: m[1], as: m[2], away, league };
}
// varied human-style openers so posts don't read like a bot (user, 2026-10-25)
function goalHead(team, sc, min) {
  const o = [`⚽ هدف لـ${team}!`, `⚽ ${team} يسجل!`, `⚽ هدددف!`, `⚽ ${team} تهز الشباك!`];
  return o[(parseInt(min) + +sc.hs * 3 + +sc.as * 7) % o.length];
}
// country flag emoji for a national team (owner 2026-11-14: flags in the caption too, not only on the card). Clubs have no NAT_ISO entry -> no flag.
// 2026-11-15: subdivision flags — regional-indicator maths only works for 2-letter codes;
// "gb-eng" etc. produced garbage (England showed as 🇬🇧🇒🇪🇳🇬). England/Scotland/Wales get
// their proper tag-sequence flags; Northern Ireland has no Unicode flag → 🇬🇧.
const FLAG_SUB = {"gb-eng":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}","gb-sct":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}","gb-wls":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}","gb-nir":"\u{1F1EC}\u{1F1E7}"};
const flagOf = (name) => { try { const iso = NAT_ISO[teamKey(name).k]; if (!iso) return ""; if (FLAG_SUB[iso]) return FLAG_SUB[iso] + " "; if (iso.length !== 2) return ""; return String.fromCodePoint(...[...iso.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) + " "; } catch { return ""; } };
// one team per line so the score is never ambiguous in RTL (user, 2026-10-25)
function scoreLine(sc) {
  return `🔸 ${flagOf(sc.home)}${tr(sc.home)}: ${sc.hs}\n🔸 ${flagOf(sc.away)}${tr(sc.away)}: ${sc.as}`;
}
// goal scorers of one match from the league feed (for the full-time post)
let LAST_SC = null;
function goalInfo(text) {
  let m;
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) return { min: m[1], p: m[2], team: m[3], pen: /\(pen(?:alty)?\)/i.test(text) /* 2026-11-26 (sports audit): was tested only on the team capture m[3] — missed the mustCover " (pen)" suffix at the end of the line, so FT scorer lists from feed texts dropped real pen labels */ };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sGoal for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) return { min: m[2], p: m[1], team: m[3], pen: /\(pen(?:alty)?\)/i.test(text) /* 2026-11-26 (sports audit): was tested only on the team capture m[3] — missed the mustCover " (pen)" suffix at the end of the line, so FT scorer lists from feed texts dropped real pen labels */ };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sOwn goal, for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) return { min: m[2], p: m[1], team: m[3], og: true };
  return null;
}
function scorersBlock(texts, sc, posted) {
  const byGoal = new Map(); // latest post per GOAL IDENTITY (minute + credited team + scorer) — 2026-11-24 (sports audit, JSK–MCA FT): keying by scoreline dropped a goal whenever the source feed itself carried a WRONG scoreline on the goal post — the Mahious 85' post already read 1–1 (true score then 1–0), so it collided with the Benkhemassa 87' post in the byScore map and only the later one survived, leaving the FT with no scorers from the feed. A goal's identity is its minute + team + scorer; a corrected re-post of the same goal (same identity) still collapses to the latest. A VAR-cancelled goal still fails the count check below and falls back to FotMob/ESPN.
  for (const t of texts.slice().reverse()) { // oldest -> newest
    const line = t.split("\n")[0], g = goalInfo(line); if (!g) continue;
    const s2 = parseScore(line.replace(/\s\((?!agg)[^)]*\)/g, "")); if (!s2 || teamKey(s2.home).k !== teamKey(sc.home).k || teamKey(s2.away).k !== teamKey(sc.away).k) continue; // 2026-11-15: teamKey compare — "Bosnia-Herzegovina" vs "Bosnia and Herzegovina" are the same team
    byGoal.set(`${g.min}|${teamKey(g.team).k}|${playerKey(g.p || "")}`, g);
  }
  const goals = [...byGoal.values()].filter((g) => g).sort((a, b) => eval(a.min) - eval(b.min));
  if (!goals.length || goals.length !== +sc.hs + +sc.as) return ""; // never publish an incomplete or wrong list
  applyPostedMinutes(goals, posted); // 2026-11-23 (item 1): posted minutes beat feed minutes
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k); // 2026-11-15: teamKey compare, same reason
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { const k = g.p; if (!by.has(k)) by.set(k, []); by.get(k).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`);
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => `${pl(p, team)} ${ms.join("، ")}`).join(" - ");
  }).filter(Boolean);
  LAST_SC = { home: per[sc.home] || [], away: per[sc.away] || [], goals, sc };
  return lines.length ? `\n\n⚽ الأهداف:\n${lines.join("\n")}` : "";
}
function ftLine(sc) {
  const h = tr(sc.home), a = tr(sc.away), hs = +sc.hs, as = +sc.as;
  if (hs === as) return `🏁 نهاية المباراة بالتعادل بين ${flagOf(sc.home)}${h} و${flagOf(sc.away)}${a}`;
  return hs > as ? `🏁 نهاية المباراة بفوز ${flagOf(sc.home)}${h} على ${flagOf(sc.away)}${a}` : `🏁 نهاية المباراة بفوز ${flagOf(sc.away)}${a} على ${flagOf(sc.home)}${h}`;
}
// ESPN fallback for the scorers list when the feed never posted the goals (Uganda-Botswana 2026-11-14: the caf actor posted FT but the goals sat past the fetch window). ESPN summary details carry minute + team but NO scorer names, so the fallback lists team + minute only.
const ESPN_FALLBACK_LG = (lg) => { const L = String(lg || ""); if (/Africa Cup/i.test(L)) return /Qualif/i.test(L) ? "caf.nations_qual" : "caf.nations"; if (/Nations League/i.test(L)) return "uefa.nations"; if (/World Cup/i.test(L) && /Qualif/i.test(L)) return "fifa.worldq"; if (/^Premier League$/i.test(L)) return "eng.1"; if (/^La Liga$/i.test(L)) return "esp.1"; if (/^Serie A$/i.test(L)) return "ita.1"; if (/^Bundesliga$/i.test(L)) return "ger.1"; if (/^Ligue 1$/i.test(L)) return "fra.1"; if (/AFC Champions League Elite/i.test(L)) return "afc.champions"; // 2026-11-24: BEFORE the generic Champions League line or AFC CL maps to uefa.champions
  if (/Champions League/i.test(L)) return "uefa.champions"; if (/Europa League/i.test(L) && !/Conference/i.test(L)) return "uefa.europa"; if (/CAF Champions League/i.test(L)) return "caf.champions"; if (/CAF Confederation Cup/i.test(L)) return "caf.confed"; return ""; }; // extended 2026-11-14 (merged stats card): top leagues too — same fail-closed mapping, also feeds the scorers fallback
// FotMob matchDetails (same FMUA headers as the referee leg): one call gives goals + stats.
// The fm id IS the FotMob match id ("fm" + mt.id), so no ESPN-id resolution is needed here.
async function fmDetails(env, mid, fresh = false) { // 2026-11-20 RADICAL: per-invocation cache (same pattern as fmBundleCached) — isCupFinal and verifyFeedFt fetch the SAME match id in one tick; one live fetch, not two. The cache lives on env (fresh per tick, never shared across ticks), so the DO-cache staleness lesson does not apply. A match that finishes mid-tick is seen as unfinished by the later reader and retried next tick. 2026-11-26 (sports audit, missing Brugge FT): the FT/HT 45s retry re-fetched through this cache, so it returned the SAME stale det and burned 45s of tick time for nothing on a 6-simultaneous-FT night — pass fresh=true for a retry so the cache entry is dropped first.
  try {
    env = env || {};
    if (!env.__fmDetails) env.__fmDetails = new Map();
    if (fresh) env.__fmDetails.delete(mid); // retry after a wait: drop the cached (stale) promise so the re-fetch is live
    if (!env.__fmDetails.has(mid)) {
      env.__fmDetails.set(mid, (async () => { try { const r = await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA); if (!r.ok) return null; return await r.json(); } catch { return null; } })());
    }
    return await env.__fmDetails.get(mid);
  } catch { return null; }
}
const FM_POS = { 0: "G", 1: "D", 2: "M", 3: "F" }; // FotMob usualPlayingPositionId -> POSRANK letter (0 GK, 1 DF, 2 MF, 3 FW; verified on Somalia-Ghana 2026-11-16)
function fmLineupsFrom(det) { // FotMob content.lineup -> the SAME ro shape lineupRun builds from ESPN rosters {team, home, f, xi:[{n,j,pos}], coach}
  const lu = det?.content?.lineup; if (!lu || !lu.homeTeam || !lu.awayTeam) return [];
  // 2026-11-26 (sports audit, Boca–Rivadavia predicted XI): FotMob serves PREDICTED XIs (lineupType "predicted") before the official teamsheet — posting one as "التشكيلة الرسمية" put 4 wrong starters on the page (Ascacíbar/Belmonte, suspended Florentín/Ríos, Osella/Studer, Bucca/Atencio). A predicted lineup is never a lineup: return [] so lineupRun retries next tick (the confirmed XI lands ~60 min before KO; the 45-min window gives it room). Unknown types fail open (only "predicted" is rejected).
  if (String(lu.lineupType || "").toLowerCase() === "predicted") return [];
  const side = (t, home) => ({ team: t.name, home, f: t.formation || "", xi: (t.starters || []).map((p) => ({ n: p.name, j: parseInt(p.shirtNumber, 10) || 99, pos: FM_POS[p.usualPlayingPositionId] || "M" })), coach: t.coach?.name || "" });
  const ro = [side(lu.homeTeam, true), side(lu.awayTeam, false)];
  // A starter who is on FotMob's per-team `unavailable` list for this match (suspension/injury) proves the XI is stale/predicted even when lineupType says "standard" — a confirmed XI cannot contain an unavailable player. Reject the whole XI (the replacement is unknown; retry next tick). Same source, so full playerKey match is exact.
  const unav = new Set();
  for (const t of [lu.homeTeam, lu.awayTeam]) for (const u of (t.unavailable || [])) { try { const k = playerKey(u.name || ""); if (k) unav.add(k); } catch {} }
  if (unav.size && ro.some((r) => r.xi.some((p) => unav.has(playerKey(p.n || ""))))) return [];
  return ro;
}
// FotMob `unavailable` names for a fixture (surname keys) — the cross-source check for lineupRun's ESPN-sourced XI: ESPN carries no predicted flag, so a starter who is suspended/injured for this match proves the XI is predicted/stale. Surnames (not full names) because the sources spell differently ("Juan Manuel Elordi" vs "Juan Elordi", "Emmanuel Gómez Riga" vs "Emmanuel Gómez"). Returns null when the FotMob match cannot be resolved (fail-open: no check, never blocks a lineup); an empty Set when resolved with nobody unavailable. Same lookup as fmLineupsByTeams.
async function fmUnavailableNames(env, home, away, dateYmd) {
  try {
    const hk = teamKey(home).k, ak = teamKey(away).k;
    if (!hk || !ak) return null;
    for (const d of [dateYmd, ymdShift(dateYmd, 1), ymdShift(dateYmd, -1)]) {
      const j = await fmBundleCached(env, d); if (!j) continue;
      let mid = null;
      for (const lg of (j.leagues || [])) { for (const m of (lg.matches || [])) { const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k; if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) { mid = m.id; break; } } if (mid) break; }
      if (!mid) continue;
      const det = await fmDetails(env, mid); if (!det) return null;
      const lu = det?.content?.lineup; if (!lu) return new Set();
      const out = new Set();
      for (const t of [lu.homeTeam, lu.awayTeam]) for (const u of (t?.unavailable || [])) { try { const k = playerKey(u.name || ""); const sur = k.split(" ").pop(); if (sur) out.add(sur); } catch {} }
      return out;
    }
  } catch {}
  return null;
}
async function fmLineupsByTeams(env, home, away, dateYmd) { // -> ro [{team, home, f, xi, coach}] | []; 2026-11-17 v85 (Niger-Morocco line-up missed): ESPN's summary carries NO XI in the pre-match window for CAF qualifiers, and the lineupRun FotMob fallback only fires when e.id starts with "fm" — ESPN-sourced leagues (caf.nations_qual etc.) never do, so the fallback is dead code for them and the line-up is skipped even though FotMob has the XI. Resolve the FotMob match by teams + date instead (same lookup as fotmobScorersByTeams / fotmobReferee).
  try {
    const hk = teamKey(home).k, ak = teamKey(away).k;
    if (!hk || !ak) return [];
    for (const d of [dateYmd, ymdShift(dateYmd, 1), ymdShift(dateYmd, -1)]) {
      const j = await fmBundleCached(env, d); if (!j) continue;
      let mid = null;
      for (const lg of (j.leagues || [])) { for (const m of (lg.matches || [])) { const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k; if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) { mid = m.id; break; } } if (mid) break; } // either orientation — same pattern as fotmobReferee
      if (!mid) continue;
      const det = await fmDetails(env, mid); if (!det) return [];
      const ro = fmLineupsFrom(det);
      if (ro.length === 2 && ro.every((r) => r.xi.length === 11)) return ro;
      return []; // FotMob has the match but no full XI yet — do not keep retrying other dates
    }
  } catch {}
  return [];
}
function fmScorersFrom(det, sc, posted) { // same shape as espnScorersFallback {blk, home, away} — both now carry scorer names (ESPN path fixed 2026-11-16)
  const evs = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  if (!evs.length || evs.length !== +sc.hs + +sc.as) return null; // never publish an incomplete or wrong list
  const goals = evs.map((x) => {
    const min = fmMinStr(x); // "90 + 4" -> "90+4"
    const pen = x.goalDescription === "Penalty" || x.suffix === "Pen";
    const og = x.ownGoal === true || x.suffix === "OG";
    const team = x.isHome ? sc.home : sc.away; // FotMob isHome is the CREDITED side for every goal incl. OGs (verified live 2026-11-16: Karnicnik OG, Slovenia player, isHome=false -> Kosovo, newScore [0,2]) — NO flip
    return { min, pen, og, team, p: x.player?.name || "", t: +x.time || 0, ot: +x.overloadTime || 0 };
  }).sort((a, b) => (a.t - b.t) || (a.ot - b.ot));
  applyPostedMinutes(goals, posted); // 2026-11-23 (item 1): posted minutes beat feed minutes
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k);
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { if (!by.has(g.p)) by.set(g.p, []); by.get(g.p).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`); // card columns: short markers, same as scorersBlock/LAST_SC
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => `${pl(p, team)} ${ms.join("، ")}`).join(" - "); // caption: full markers, same as scorersBlock
  }).filter(Boolean);
  if (!lines.length) return null;
  return { blk: `\n\n⚽ الأهداف:\n${lines.join("\n")}`, home: per[sc.home] || [], away: per[sc.away] || [] };
}
function fmStatsFrom(det, kind) { // same shape as espnStatsFor {home, away} with string fields + internal _period ("All"|"FirstHalf") — callers MUST strip _period before the stats reach a renderer. 2026-11-24 (Real Madrid 5-1 PSV FT card carried HT stats): the period is a function of the match state — FT (kind==="ft") OR a finished match reads Periods.All ONLY (never FirstHalf, never SecondHalf alone, never FirstHalf+SecondHalf — possession is a percentage); HT/live reads FirstHalf ?? All (identical at HT).
  const P = det?.content?.stats?.Periods || {};
  const finished = !!det?.header?.status?.finished;
  const wantAll = kind === "ft" || finished;
  const per = wantAll ? P.All : (P.FirstHalf ?? P.All);
  const period = wantAll ? "All" : (P.FirstHalf ? "FirstHalf" : "All");
  if (!per) return null;
  const items = (per.stats || []).flatMap((g) => g.stats || []);
  const find = (k) => items.find((x) => x && x.key === k && Array.isArray(x.stats) && typeof x.stats[0] === "number" && typeof x.stats[1] === "number");
  const bp = find("BallPossesion"), sh = find("total_shots"), ot = find("ShotsOnTarget"), co = find("corners"); // note FotMob's own typo: BallPossesion
  const ap = items.find((x) => x && x.key === "accurate_passes" && Array.isArray(x.rawStats) && x.rawStats[0]?.total && x.rawStats[1]?.total);
  if (!bp || !sh || !ot || !co || !ap) return null; // fail-closed, same gates as espnStatsFor
  const pa = find("passes");
  const passes = pa ? [String(pa.stats[0]), String(pa.stats[1])] : [String(ap.rawStats[0].total), String(ap.rawStats[1].total)];
  const pct = (r) => String(Math.round((r.value / r.total) * 100));
  const one = (i) => ({ poss: String(bp.stats[i]), shots: String(sh.stats[i]), onTarget: String(ot.stats[i]), passes: passes[i], passPct: pct(ap.rawStats[i]), corners: String(co.stats[i]) });
  return { home: one(0), away: one(1), _period: period };
}
async function fotmobScorersByTeams(env, sc) { // FotMob scorers for ANY match (incl. friendlies — no ESPN league needed): find the match by team names + date, then matchDetails. 2026-11-17 (Momo: Malaysia-Yemen FT posted with NO scorers — the feed carried only 2 of 3 scorer names so scorersBlock fail-closed, and "International Friendly" is not in ESPN_FALLBACK_LG so the ESPN fallback returned null). FotMob covers every match; verified live on Malaysia-Yemen (id 6539353): Chin 6', Chin 58', Al-Sheraji 77'.
  try {
    const hk = teamKey(sc.home).k, ak = teamKey(sc.away).k;
    if (!hk || !ak) return null;
    const today = ymd(new Date());
    for (const d of [today, ymdShift(today, -1)]) { // today, then yesterday (a late kickoff can sit on the previous UTC date)
      const j = await fmBundleCached(env, d); if (!j) continue;
      let mid = null;
      for (const lg of (j.leagues || [])) { for (const m of (lg.matches || [])) { const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k; if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) { mid = m.id; break; } } if (mid) break; } // either orientation — same pattern as fotmobReferee
      if (!mid) continue;
      const det = await fmDetails(env, mid); if (!det) return null;
      return fmScorersFrom(det, sc, await postedGoalMinutes(env, mid)); // 2026-11-23 (item 1): posted minutes beat feed minutes; null when the goals have not all landed yet — the caller retries after 45 s
    }
  } catch {}
  return null;
}
// ===== Pre-publish goal verifier (2026-11-20, Sétif false goal — see goalbot-source-research-2026-11-20/verification-design.md) =====
// A feed goal is checked against FotMob (the second source, already integrated) BEFORE it
// publishes. FAIL OPEN unless PROVEN false: FotMob down / match not found / too early ->
// post as today. Only a proof drops a goal. The EVENT is verified, never the name: a
// scorer-name mismatch never drops a goal (FotMob's player name is the authority, and a
// wrong name on a real goal still posts). Rules (design §5): P1 score-arithmetic proof,
// P2 finished-match proof, S1 absence + clock, S2 score disagreement + clock, C1 goal at
// minute ±1 for the team, C2 arithmetic consistent, U1/U2/U3 unknown -> post.
// FotMob event fields, verified live 2026-11-20 (match 5989885, Sétif–Biskra): events have
// homeScore/awayScore = the PRE-goal scores (32' Belkhadem pre [0,0] -> post [0,1]; 55'
// Zerrouki pre [0,1] -> post [1,1]) — there is NO newScore field, so the post-goal score
// is pre + 1 on the credited side. liveTime.short is e.g. "86‎’‎" (parseInt handles it).
// Budget: 1 shared day-bundle per invocation (per-invocation Map on env) + 1 matchDetails
// per verified goal; run__0 caps verifications at 8/tick and skips goals older than 15 min.
function fmBundleCached(env, d) { // per-invocation bundle cache — env is the fresh wrapState wrapper, never shared across ticks
  if (!env.__fmBundle) env.__fmBundle = new Map();
  if (!env.__fmBundle.has(d)) env.__fmBundle.set(d, fmDayBundle(env, d));
  return env.__fmBundle.get(d);
}
function feedLeagueKey(league, actor) { // feed league string + actor -> canonical lg key ("" = unknown). Mirrors toArabic's actor overrides: the actor is the only disambiguator for bare shared names ("Ligue 1" = FRA via the ligue1 actor, ALG via the algeria actor). The feed path has no ccode — this is the best it can do; the FotMob path uses fmLgKey(name, ccode) instead.
  const L = nmBase(league || ""); // 2026-11-22: diacritic-insensitive ("Série A" from an actor must match the same as "Serie A"); the /i regexes below still match the lowercased form
  const A = String(actor || "");
  if (A.startsWith("saudi") && L === "pro league") return "sau.1";
  if (A.startsWith("algeria") && /^Ligue 1$/i.test(L)) return "alg";
  if (A.startsWith("brasil") && /^Serie A$/i.test(L)) return "bra.1";
  if (/Liga Profesional/i.test(L)) return "arg.1";
  if (/^Ligue 1$/i.test(L)) return "fra.1";
  if (/^Premier League$/i.test(L)) return "eng.1"; // bare PL in the FEED is EPL (feed actors are per-league; Egypt has no feed actor)
  if (/^La Liga$/i.test(L)) return "esp.1";
  if (/^Serie A$/i.test(L)) return "ita.1";
  if (/^Bundesliga$/i.test(L)) return "ger.1";
  if (/AFC Champions League Elite/i.test(L)) return "afc.champions"; // 2026-11-24 (AFC CL Elite)
  return "";
}
async function fmFindMatch(env, sc, wantKey = "") { // FotMob match id for a parsed score, or null (unknown — match not found). wantKey (a canonical lg key, e.g. from feedLeagueKey) FILTERS by league: a team-name match in the wrong league is not a match. Without wantKey the old team-only behaviour is kept (existing callers).
  try {
    const hk = teamKey(sc.home).k, ak = teamKey(sc.away).k;
    if (!hk || !ak) return null;
    const today = ymd(new Date());
    const pref = (a, b) => a && b && (a === b || a.startsWith(b + " ") || b.startsWith(a + " ")); // 2026-11-22: short-name fallback — the actor writes "Newcastle", FotMob writes "Newcastle United" (NM_DROP cannot drop "united": Manchester City vs Manchester United would collide). A whole-word prefix on BOTH teams, returned only when the candidate is UNIQUE, so a Manchester-style ambiguity still returns null instead of a wrong match.
    const cands = [];
    for (const d of [today, ymdShift(today, -1)]) { // today, then yesterday (a late kickoff can sit on the previous UTC date)
      const j = await fmBundleCached(env, d); if (!j) continue;
      for (const lg of (j.leagues || [])) {
        if (wantKey && fmLgKey(lg.name || "", lg.ccode) !== wantKey) continue; // league filter: wrong-league twins (league + cup same weekend, Arsenal W) never verify a goal/FT
        for (const m of (lg.matches || [])) {
          const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k;
          if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) return m.id;
        }
      }
      for (const lg of (j.leagues || [])) { // second pass, same league filter: short-name prefix matches, collected and returned only when unique
        if (wantKey && fmLgKey(lg.name || "", lg.ccode) !== wantKey) continue;
        for (const m of (lg.matches || [])) {
          const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k;
          if ((pref(mh, hk) && pref(ma, ak)) || (pref(mh, ak) && pref(ma, hk))) cands.push(m.id);
        }
      }
    }
    if (cands.length === 1) return cands[0]; // unique short-name candidate (Newcastle -> Newcastle United); ambiguous stays unknown
  } catch {}
  return null;
}
function fmClock(det) { // current match minute: liveTime short, else latest event minute
  // 2026-11-21 (One Gate leftovers, code-trace class 14): parseInt truncated stoppage time ("45+2'" -> 45, "90+4'" -> 90).
  // True minutes now (goalMin: "90+4" -> 94); the event fallback uses time + overloadTime (FotMob: time=90, overloadTime=8 for 90+8').
  const s = String(det?.header?.status?.liveTime?.short ?? det?.header?.status?.liveTime?.long ?? "");
  const m = goalMin(s.replace(/['\s\u2019\u200e\u200f]/g, "")); // goalMin needs a bare "90+4" ("90+4'" would parse the "4'" part as 0); strip FotMob's real marks too (U+2019 right quote + LRM/RLM) — a live "78\u200e\u2019\u200e" clock parsed as 0 before this fix (26 Nov 2026)
  if (!Number.isNaN(m) && m > 0) return m;
  if (/^\s*\d/.test(s)) return 0; // numeric liveTime of 0 (match just kicked off) is a real clock, not an unknown one
  let mx = 0; for (const e of (det?.content?.matchFacts?.events?.events || [])) { const t = (+e.time || 0) + (+e.overloadTime || 0); if (t > mx) mx = t; }
  return mx;
}
function verifyGoalDecide(det, sc, min, team) { // PURE decision on fetched details (null = FotMob down): {v: "confirmed"|"contradicted"|"unknown", why}
  if (!det) return { v: "unknown", why: "U1-fotmob-down" };
  const goals = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  const clock = fmClock(det);
  min = goalMin(min); // 2026-11-21 (class 14): the claimed minute may be "90+4" — compare TRUE minutes (94), not the truncated 90
  const fmMin = (g) => (+g.time || 0) + (+g.overloadTime || 0); // FotMob stoppage goal: time=90, overloadTime=8 -> 98
  const ltRaw = String(det?.header?.status?.liveTime?.short ?? det?.header?.status?.liveTime?.long ?? "");
  const clockKnown = clock > 0 || /^\s*\d/.test(ltRaw); // 2026-11-21 (class 14): a 0 clock from a non-numeric liveTime ("HT") with no events is UNKNOWN, not 0' — it must not C2-confirm any goal
  const finished = !!det?.header?.status?.finished;
  const hs = +sc.hs || 0, as = +sc.as || 0; // claimed score AFTER the goal
  const homeK = teamKey(sc.home).k, awayK = teamKey(sc.away).k, teamKk = teamKey(team).k;
  // FotMob's home may be sc.away (fmFindMatch matches both orientations) — normalize.
  const detHomeK = teamKey(det?.header?.teams?.[0]?.name || "").k;
  const detHomeIsScHome = !detHomeK || detHomeK === homeK;
  const sideK = (g) => { const fmHome = !!g.isHome; return (detHomeIsScHome ? fmHome : !fmHome) ? homeK : awayK; }; // isHome is the CREDITED side for every goal incl. OGs
  const pre = (g) => { const h = +(g.homeScore ?? 0), a = +(g.awayScore ?? 0); return detHomeIsScHome ? [h, a] : [a, h]; }; // pre-goal scores, in sc orientation
  const hasMatch = goals.some((g) => Math.abs(fmMin(g) - min) <= 1 && sideK(g) === teamKk); // C1 condition (a goal at min ±1 for the claimed team, any scorer name)
  // P2: finished match whose final score cannot contain the claimed goal
  if (finished) {
    const ht = det?.header?.teams || [];
    let fh = null, fa = null;
    if (ht.length === 2) {
      const h0 = teamKey(ht[0]?.name || "").k, a0 = teamKey(ht[1]?.name || "").k;
      if (h0 === homeK && a0 === awayK) { fh = +ht[0].score || 0; fa = +ht[1].score || 0; }
      else if (h0 === awayK && a0 === homeK) { fh = +ht[1].score || 0; fa = +ht[0].score || 0; }
    }
    if (fh === null) { fh = goals.filter((g) => sideK(g) === homeK).length; fa = goals.filter((g) => sideK(g) === awayK).length; }
    if (fh < hs || fa < as) return { v: "contradicted", why: "P2-finished" };
  }
  // 2026-11-25 (Leipzig Nusa 90+4' posted as 90'): a claim at the BASE minute of a FotMob stoppage goal is the SAME goal, not a contradiction — the actor truncates stoppage. Confirm it (with the true minute) instead of letting P1 fire on FotMob's own goal. Score arithmetic must agree (FotMob goal's post-score == claimed post-goal score), so a phantom at the base minute cannot ride a real stoppage goal.
  if (!hasMatch) {
    const alias = goals.find((g) => (+g.time || 0) === min && (+g.overloadTime || 0) > 0 && sideK(g) === teamKk && (() => { const p = pre(g); const ph = p[0] + (sideK(g) === homeK ? 1 : 0), pa = p[1] + (sideK(g) === awayK ? 1 : 0); return ph === hs && pa === as; })());
    if (alias) return { v: "confirmed", why: "C1-stoppage-alias", mmin: fmMinStr(alias) };
  }
  // P1: a LATER FotMob goal whose pre-goal score is below the claimed post-goal score
  // (scores only rise — had the claimed goal existed, the later pre-goal score would be >= it)
  // 2026-11-22 (Espi 85' false drop): the SAME goal recorded 1 minute later in FotMob
  // (actor 85' vs FotMob 86') is not a "later" goal — its pre-goal score [1,1] is below
  // the claimed post-goal [2,1] and P1 fired on FotMob's own goal. Same ±1 tolerance
  // as C1: only a goal strictly later than min+1 can contradict.
  for (const g of goals) { if (fmMin(g) > min + 1) { const p = pre(g); if (p[0] < hs || p[1] < as) return { v: "contradicted", why: "P1-arithmetic" }; } }
  // 2026-11-24 (Al-Sadd Waad 22' skip + phantom Ronaldo 35' post): S1/S2 used to
  // CONTRADICT here — clock >= min+10 and no FotMob goal at min ±1 for the
  // claimed team. That is exactly what FotMob EVENT LAG looks like: the real
  // Waad goal was invisible to both paths inside its window, so S1 dropped it
  // permanently (run__0 advanced the high-water mark past it, never retried).
  // Absence in FotMob's list is NOT proof of falsehood — only P1/P2 above are
  // (positive arithmetic proof). So absence is now DEFERRED, not terminal:
  // unknown/U4-late-unconfirmed, and run__0 HOLDS the high-water mark so the
  // goal is re-checked on later ticks while the actor item is still fresh
  // (< 30 min). A false goal is therefore never posted — it is held, then aged
  // out by the 30-min freshness filter — and a real late goal posts the moment
  // FotMob lists it (C1 below). Goals FotMob lists only after the actor item
  // aged out are recovered live by mustCoverTick's late recovery instead.
  // (The old S2 block below S1 was dead code — S1's identical guard returned
  // first — so it is removed, not moved.)
  if (clock >= min + 10 && !hasMatch) return { v: "unknown", why: "U4-late-unconfirmed" };
  // C1: FotMob has a goal at min ±1 for the claimed team (any scorer name — names are never compared)
  if (hasMatch) {
    // 2026-11-26 (sports audit, Kaiky OG 83' vs 82'): C1 confirmed but returned no minute, so the actor's 83' stood though FotMob had the goal at 82' — only the stoppage alias returned mmin. Return FotMob's minute when it differs, so the caption + card render the verified minute. When several FotMob goals are within ±1, prefer the one whose post-goal score matches the claimed score (same arithmetic as the alias); otherwise the first.
    const hit = goals.find((g) => Math.abs(fmMin(g) - min) <= 1 && sideK(g) === teamKk && (() => { const p = pre(g); const ph = p[0] + (sideK(g) === homeK ? 1 : 0), pa = p[1] + (sideK(g) === awayK ? 1 : 0); return ph === hs && pa === as; })()) || goals.find((g) => Math.abs(fmMin(g) - min) <= 1 && sideK(g) === teamKk);
    if (hit) { const fm = fmMinStr(hit); if (fm !== String(min)) return { v: "confirmed", why: "C1-minute-team", mmin: fm }; }
    return { v: "confirmed", why: "C1-minute-team" };
  }
  // 2026-11-24 (phantom Ronaldo 35'): C2 used to CONFIRM a goal FotMob does
  // NOT contain at all, on clock arithmetic alone (clock < min+10) — the
  // phantom hole. A goal FotMob has not (yet) listed is now UNCONFIRMED, not
  // confirmed: unknown/U3-settle, and run__0 holds it for a re-check on the
  // next tick instead of posting it. The fast path is unchanged: a goal FotMob
  // HAS (C1 above) still posts immediately, with no settle delay. Only
  // unconfirmed goals wait — and only until FotMob confirms them or the item
  // ages out. This deliberately changes the old contract (test-verify-goal #3
  // "too-early-posts" expected C2-confirm); the new contract is: no FotMob
  // goal, no post — settle first.
  if (clockKnown && clock < min + 10) return { v: "unknown", why: "U3-settle" };
  if (!clockKnown) return { v: "unknown", why: "U2-clock-unknown" }; // the clock is blind (non-numeric liveTime, no events): neither confirm nor contradict
  return { v: "unknown", why: "U2-too-early" };
}
async function verifyEspnGoal(env, sc, min, team) { // SECOND SOURCE (2026-11-24, Felix 52' lateness): ESPN summary details[] carry clock displayValue + team + scoringPlay — the same minute+team check as C1, against a source that listed Waad 22' promptly while FotMob lagged 15-25 min. Runs ONLY when FotMob says unknown/U3/U4 (never overrides a FotMob contradiction: P1/P2 still drop). Fail open: any fetch/mapping failure returns unknown/U1-espn-down and the caller keeps holding. Scoreboard + summary each fetched at most once per tick per league/event, cached per-invocation on env.__espnGoal (same pattern as fmDetails).
  // NOTE (coordinator correction to the research spec): do NOT route through espnEvents() here — it is FotMob-first and returns the fm id ("fm6050103") for any match FotMob's day bundle lists (fmMatchLeagues + fmNameOk match "AFC Champions League Elite West", verified live in Node), which has no ESPN summary. The spec's espnEvents route would return U1-espn-nomatch for exactly the matches that need the second source. Fetch the ESPN scoreboard directly instead.
  try {
    const lg = ESPN_FALLBACK_LG(sc.league); if (!lg) return { v: "unknown", why: "U1-espn-noleague" };
    if (!env.__espnGoal) env.__espnGoal = new Map();
    const sbK = `espn:sb:${lg}:${ymd(new Date())}`;
    if (!env.__espnGoal.has(sbK)) env.__espnGoal.set(sbK, (async () => { try { const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${ymd(new Date())}`, EH)).json(); return (j.events || []).map((ev) => { const cs = ev.competitions?.[0]?.competitors || []; const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away"); return { id: ev.id, home: h?.team?.displayName, away: a?.team?.displayName }; }); } catch { return null; } })());
    const evs = await env.__espnGoal.get(sbK);
    const e = (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.home).k && teamKey(x.away || "").k === teamKey(sc.away).k)
      || (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.away).k && teamKey(x.away || "").k === teamKey(sc.home).k);
    if (!e || String(e.id || "").startsWith("fm")) return { v: "unknown", why: "U1-espn-nomatch" };
    const ck = `espn:goal:${lg}:${e.id}`;
    if (!env.__espnGoal.has(ck)) env.__espnGoal.set(ck, (async () => { try { const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/summary?event=${e.id}`, EH)).json(); return ((j.header || {}).competitions || [{}])[0].details || []; } catch { return null; } })());
    const det = await env.__espnGoal.get(ck);
    if (!det) return { v: "unknown", why: "U1-espn-down" };
    const teamKk = teamKey(team).k;
    const hasMatch = det.some((d) => d && d.scoringPlay !== false && d.clock && d.clock.displayValue && d.team && d.team.displayName
      && Math.abs(goalMin(String(d.clock.displayValue).replace(/'/g, "")) - goalMin(min)) <= 1
      && teamKey(d.team.displayName).k === teamKk);
    // 2026-11-25 DEVIATION from IMPLEMENTATION-SPEC.md E3 (see IMPLEMENTATION.md): the alias MUST be checked BEFORE the hasMatch early-return, not after it. As specified, the alias was dead code: hasMatch computed goalMin("90'+4'") = 90 (goalMin truncates the "4'" part to 0 via +"4'" || 0), so a claim at the base minute 90 already confirmed C4-espn-minute-team and the alias after it could never fire — and B4 (ESPN "90'+4'" vs claim 90 -> C4-espn-stoppage-alias, mmin "90+4") could never pass. 2026-11-25 COORDINATOR FIX (E3b): hasMatch now strips ALL apostrophes (.replace(/'/g, "")) so it compares TRUE minutes — goalMin("90+4") = 94 — which also fixes the mirror case (claim at the true minute 94 vs ESPN "90'+4'" -> C4, B4b). With true-minute comparison the alias-first order is still required, now for the opposite reason: without it a claim at the base minute 90 would FAIL hasMatch (|94-90| = 4) and fall to U4 before ever reaching the alias. A plain "90'" event has over=0, so no alias; hasMatch still confirms C4 as before.
    const espnMinParts = (dv) => { const s = String(dv || "").replace(/'/g, ""); const m = s.match(/^(\d+)\+(\d+)$/); return m ? { base: +m[1], over: +m[2], str: s } : { base: goalMin(s), over: 0, str: s }; };
    const aliasEv = det.find((d) => d && d.scoringPlay !== false && d.clock && d.clock.displayValue && d.team && d.team.displayName
      && teamKey(d.team.displayName).k === teamKk && (() => { const p = espnMinParts(d.clock.displayValue); return p.over > 0 && p.base === goalMin(min); })());
    if (aliasEv) return { v: "confirmed", why: "C4-espn-stoppage-alias", mmin: espnMinParts(aliasEv.clock.displayValue).str };
    if (hasMatch) {
      // 2026-11-26 (sports audit, Kaiky OG 83' vs 82'): same as C1 — a plain minute confirm returned no minute, so the actor's minute stood. Return ESPN's minute when it differs, so the caption + card render the verified minute.
      const hit = det.find((d) => d && d.scoringPlay !== false && d.clock && d.clock.displayValue && d.team && d.team.displayName
        && Math.abs(goalMin(String(d.clock.displayValue).replace(/'/g, "")) - goalMin(min)) <= 1
        && teamKey(d.team.displayName).k === teamKk);
      if (hit) { const s = espnMinParts(hit.clock.displayValue).str; if (s !== String(goalMin(min))) return { v: "confirmed", why: "C4-espn-minute-team", mmin: s }; }
      return { v: "confirmed", why: "C4-espn-minute-team" };
    }
    return { v: "unknown", why: "U4-espn-unlisted" };
  } catch { return { v: "unknown", why: "U1-espn-error" }; }
}
async function verifyFeedGoal(env, sc, min, team, actor) { // {v, why, mid} — fail open on every fetch failure; mid is the FotMob id (null when no match), returned so run__0 can write the match-keyed posted record (feedGoalMark). Mirrors verifyFeedFt, which already returns mid.
  try {
    const mid = await fmFindMatch(env, sc, feedLeagueKey(sc.league, actor)); // league-filtered like verifyFeedFt: a same-teams twin in another competition must not supply the id
    if (!mid) return { v: "unknown", why: "U1-no-match", mid: null };
    const det = await fmDetails(env, mid);
    const v = verifyGoalDecide(det, sc, min, team);
    if (v.v === "unknown" && (v.why === "U3-settle" || v.why === "U4-late-unconfirmed")) {
      const e = await verifyEspnGoal(env, sc, min, team); // FotMob has not listed it yet — ask ESPN before holding. A C4 confirm posts NOW instead of waiting out FotMob's lag.
      if (e.v === "confirmed") return { ...e, mid };
    }
    return { ...v, mid };
  } catch { return { v: "unknown", why: "U1-error", mid: null }; }
}
// 2026-11-20 RADICAL (Troyes FT): FT verification — the goal guard (v135) never
// covered FTs, so a wrong-score FT posted unchecked. An FT is verified against the
// FINISHED match: FotMob's final score must equal the claimed score.
function verifyFtDecide(det, sc) { // PURE decision on fetched details (null = FotMob down): {v: "confirmed"|"contradicted"|"unknown", why}
  if (!det) return { v: "unknown", why: "U1-fotmob-down" };
  const finished = !!det?.header?.status?.finished;
  if (!finished) return { v: "contradicted", why: "P3-not-finished" }; // an FT claimed while FotMob says the match is still live
  const hs = +sc.hs || 0, as = +sc.as || 0;
  const homeK = teamKey(sc.home).k, awayK = teamKey(sc.away).k;
  const ht = det?.header?.teams || [];
  if (ht.length === 2) {
    const h0 = teamKey(ht[0]?.name || "").k, a0 = teamKey(ht[1]?.name || "").k;
    let fh = null, fa = null;
    if (h0 === homeK && a0 === awayK) { fh = +ht[0].score || 0; fa = +ht[1].score || 0; }
    else if (h0 === awayK && a0 === homeK) { fh = +ht[1].score || 0; fa = +ht[0].score || 0; }
    if (fh !== null) {
      if (fh === hs && fa === as) return { v: "confirmed", why: "C3-final-score" };
      return { v: "contradicted", why: "P4-score-mismatch" };
    }
  }
  // No team header: fall back to counting FotMob goals.
  const goals = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  const detHomeK = teamKey(det?.header?.teams?.[0]?.name || "").k;
  const detHomeIsScHome = !detHomeK || detHomeK === homeK;
  const sideK = (g) => { const fmHome = !!g.isHome; return (detHomeIsScHome ? fmHome : !fmHome) ? homeK : awayK; };
  const fh = goals.filter((g) => sideK(g) === homeK).length, fa = goals.filter((g) => sideK(g) === awayK).length;
  if (fh === hs && fa === as) return { v: "confirmed", why: "C3-final-score" };
  return { v: "contradicted", why: "P4-score-mismatch" };
}
// ===== FT stats period guard (2026-11-24, Real Madrid 5-1 PSV: the FT card rendered halftime stats — fmStatsFrom read Periods.FirstHalf unconditionally) =====
// Pure guard: an FT stats card must be PROVEN full-time before it renders. On {ok:false} the caller
// must NOT render stats — post the plain FT card (no stats rows) and guardLog "ft_stats_stale" with
// the why + fmId; NEVER silently render the stale block, NEVER drop the FT post itself.
// holdable=true means FotMob's All block has not landed yet (finished, 2nd-half goals exist, but All
// is missing or identical to FirstHalf) — the caller may hold/retry, bounded to <=2 ticks, then degrade.
function fmPeriodCounts(per) { // [shotsH, shotsA, onTH, onTA, cornersH, cornersA] | null — counting stats only (possession is a percentage, never compared for equality)
  const items = (per?.stats || []).flatMap((g) => g.stats || []);
  const get = (k) => { const x = items.find((s) => s && s.key === k && Array.isArray(s.stats) && typeof s.stats[0] === "number" && typeof s.stats[1] === "number"); return x ? [x.stats[0], x.stats[1]] : null; };
  const sh = get("total_shots"), ot = get("ShotsOnTarget"), co = get("corners");
  if (!sh || !ot || !co) return null;
  return [sh[0], sh[1], ot[0], ot[1], co[0], co[1]];
}
function fmSecondHalfGoals(det) { // true when FotMob lists a goal after minute 45 (a goal implies a 2nd-half shot on target, so All must exceed FirstHalf)
  return (det?.content?.matchFacts?.events?.events || []).some((x) => x && x.type === "Goal" && (+x.time || 0) > 45);
}
function ftAllNotLanded(det) { // finished + 2nd-half goals exist, but the All block is missing (while a FirstHalf snapshot exists) or exactly equal to FirstHalf on all counting stats -> the snapshot predates the 2nd half. NO stats block at all (neither All nor FirstHalf) is NOT holdable: that match has no stats coverage, so holding would only delay the FT — degrade to the plain card at once.
  if (!det?.header?.status?.finished) return false;
  if (!fmSecondHalfGoals(det)) return false;
  const P = det?.content?.stats?.Periods || {};
  if (!P.All) return !!P.FirstHalf;
  const a = fmPeriodCounts(P.All), f = fmPeriodCounts(P.FirstHalf);
  if (!a || !f) return true;
  return a.join(",") === f.join(",");
}
function verifyFtStats(det, st, kind) { // PURE: {ok:true} | {ok:false, why, holdable?} — st is the fmStatsFrom/espnStatsFor result (carries internal _period); det is the SAME fmDetails object the FT verification already fetched (no extra HTTP). ESPN-branch stats carry no _period and no det: they are cumulative by construction and pass unchecked.
  if (kind === "ft") {
    if (!st) return { ok: false, why: "FT-stats-missing", holdable: ftAllNotLanded(det) };
    if (st._period && st._period !== "All") return { ok: false, why: "FT-stats-not-All", holdable: ftAllNotLanded(det) };
    if (!st._period) return { ok: true }; // ESPN branch (no _period): cumulative by construction
    if (!det) return { ok: true }; // fm stats without a det to cross-check (cannot happen via espnStatsFor — a null det returns null stats)
    if (!det?.header?.status?.finished) return { ok: false, why: "FT-stats-not-finished" };
    if (ftAllNotLanded(det)) return { ok: false, why: "FT-stats-stale-vs-FirstHalf", holdable: true };
    return { ok: true };
  }
  if (!st) return { ok: false, why: "HT-stats-missing" };
  if (!st._period) return { ok: true }; // ESPN branch (no _period): live totals, correct at HT
  if (st._period === "FirstHalf") return { ok: true };
  if (st._period === "All") { const P = det?.content?.stats?.Periods || {}; if (!det || !P.FirstHalf) return { ok: true }; return { ok: false, why: "HT-stats-not-FirstHalf" }; } // All is accepted for HT only when FirstHalf is absent (All == FirstHalf at HT)
  return { ok: false, why: "HT-stats-not-FirstHalf" };
}
async function ftStatsHold(env, fmId) { // bounded FT-stats hold counter: returns the attempt count (1-based); STATE down -> 99 (degrade to the plain card, never hold forever). TTL 30 min (the FT freshness window).
  try {
    const k = "ftstats_hold:" + fmId;
    const n = (parseInt((await env.STATE.get(k)) || "0") || 0) + 1;
    await env.STATE.put(k, String(n), { expirationTtl: 1800 });
    return n;
  } catch { return 99; }
}
async function verifyFeedFt(env, sc, actor) { // {v, why, mid} — FT verification, FAIL-CLOSED on unknown (an FT that cannot be verified does not post; a late correct FT beats an early wrong one). Returns the FotMob match id so the caller can use the canonical dedupe key.
  try {
    const wantKey = feedLeagueKey(sc.league, actor);
    const mid = await fmFindMatch(env, sc, wantKey);
    if (!mid) return { v: "unknown", why: "U1-no-match", mid: null };
    const det = await fmDetails(env, mid);
    const d = verifyFtDecide(det, sc);
    return { ...d, mid };
  } catch { return { v: "unknown", why: "U1-error", mid: null }; }
}
// ===== Fixture truth gate (CRB–CSC radical fix, 2026-11-26; design §5) =====
// The feed path posted a kickoff + half-time for CRB–CSC on 25 Nov 2026 — a match
// POSTPONED before kick-off that never started — because no feed item ever
// checked the fixture's own status. Every publishable claim (KO/goal/HT/red/
// VAR/pen/FT) must now pass this gate first: one FotMob matchDetails read
// resolves the fixture's TRUE state, and the publish decision follows the
// state, never the feed's word alone. Fail CLOSED on every failure mode; the
// ONLY fail-open is a total FotMob outage, and only for goals/FTs, text-only,
// audit-queued (design §5.3).
// State mapping (fixtureTruthDecide, PURE — harness-testable):
//   reason postponed/suspended/abandoned/cancelled (FotMob reason FIRST — the
//   CRB fixture is cancelled:true AND reason=postponed; the reason is the
//   specific fact) -> that state
//   cancelled flag (no reason) -> cancelled
//   finished -> finished | started -> live
//   started=false + KO in the past >15 min -> postponed (a match that never
//   started long after its whistle is not "not started", it is postponed)
//   started=false + KO in the future -> not-started
//   no match in FotMob -> absent | fetch failure -> unknown
function fixtureTruthDecide(det, sc, nowMs) {
  if (!det) return { state: "unknown", score: null, clock: null, why: "U1-fotmob-down" }; // no details at all (fetch failed) is unknown, not not-started
  const st = det?.header?.status || {};
  const reasonKey = String(st.reason?.longKey || st.reason?.long || "").toLowerCase();
  const reasonShort = String(st.reason?.short || "").toUpperCase();
  const scoreOf = () => { // orient the header score to sc (home/away), or null.
    // FotMob header.teams is ORDERED [home, away] — there is NO isHome field
    // (verified live 26 Nov 2026 on 5989893 + 5897682); the teamKey check
    // guards a swap, and an unrecognised name trusts the order.
    try {
      const ts = det?.header?.teams || [];
      if (ts.length < 2 || !sc) return null;
      const hs = +ts[0].score, as = +ts[1].score;
      if (Number.isNaN(hs) || Number.isNaN(as)) return null;
      const firstIsHome = teamKey(ts[0].name || "").k === teamKey(sc.home || "").k;
      const firstIsAway = teamKey(ts[0].name || "").k === teamKey(sc.away || "").k;
      if (firstIsHome) return { hs, as };
      if (firstIsAway) return { hs: as, as: hs };
      return { hs, as };
    } catch { return null; }
  };
  if (reasonKey.includes("postpon") || reasonShort === "PP") return { state: "postponed", score: null, clock: null, why: "P5-postponed" };
  if (reasonKey.includes("suspend")) return { state: "suspended", score: null, clock: null, why: "P5-suspended" };
  if (reasonKey.includes("abandon")) return { state: "abandoned", score: null, clock: null, why: "P5-abandoned" };
  if (reasonKey.includes("cancel") || st.cancelled) return { state: "cancelled", score: null, clock: null, why: "P5-cancelled" };
  if (st.finished) return { state: "finished", score: scoreOf(), clock: null, why: "C3-finished" };
  if (st.started) return { state: "live", score: scoreOf(), clock: fmClock(det), why: "C5-live" };
  const koMs = Date.parse(st.utcTime || "");
  if (!Number.isNaN(koMs) && (nowMs || Date.now()) - koMs > 15 * 60000) return { state: "postponed", score: null, clock: null, why: "P5-postponed-late" };
  return { state: "not-started", score: null, clock: null, why: "U5-not-started" };
}
async function fixtureTruth(env, opts) { // {state, fmId, score, clock, source, why, outage} — never throws. Resolves the fixture via fmFindMatch (today+yesterday bundles, league-filtered); a null match is "absent" UNLESS both day bundles failed to load, which is a total FotMob outage ("unknown" + outage:true).
  try {
    const { home, away, league, actor, lgKey } = opts || {};
    const sc = { home: home || "", away: away || "", league: league || "" };
    const wantKey = (lgKey !== undefined && lgKey !== null) ? lgKey : feedLeagueKey(league, actor); // an explicitly-passed "" is a team-only lookup (the manual path: the league string is ambiguous) — it must NOT fall back to feedLeagueKey (|| treats "" as falsy)
    const mid = await fmFindMatch(env, sc, wantKey);
    if (!mid) {
      let outage = false;
      try {
        const today = ymd(new Date());
        const b0 = await fmBundleCached(env, today);
        const b1 = await fmBundleCached(env, ymdShift(today, -1));
        outage = !b0 && !b1; // fmBundleCached reuses fmFindMatch's cached promises — no extra fetches
      } catch {}
      if (outage) return { state: "unknown", fmId: null, score: null, clock: null, source: "fotmob", why: "U1-fotmob-outage", outage: true };
      return { state: "absent", fmId: null, score: null, clock: null, source: "fotmob", why: "U1-no-match" };
    }
    const det = await fmDetails(env, mid); // cached per invocation — the decide below costs no extra fetch
    const d = fixtureTruthDecide(det, sc);
    return { ...d, fmId: mid, source: "fotmob" };
  } catch { return { state: "unknown", fmId: null, score: null, clock: null, source: "fotmob", why: "U1-error" }; }
}
// KO verdicts from a truth state (shared by verifyKoDecide and verifyFeedKo):
// live -> confirmed; finished/postponed/cancelled/suspended/abandoned ->
// contradicted (the KO claim is false); not-started/unknown -> unknown (hold).
function koVerdict(state) {
  if (state === "live") return { v: "confirmed", why: "C5-started" };
  if (state === "finished") return { v: "contradicted", why: "P5-finished" };
  if (state === "postponed") return { v: "contradicted", why: "P5-postponed" };
  if (state === "cancelled") return { v: "contradicted", why: "P5-cancelled" };
  if (state === "suspended") return { v: "contradicted", why: "P5-suspended" };
  if (state === "abandoned") return { v: "contradicted", why: "P5-abandoned" };
  if (state === "not-started") return { v: "unknown", why: "U5-not-started" };
  return { v: "unknown", why: "U1-fotmob-down" };
}
// 2026-11-26 (CRB–CSC phantom KO): KO fixture-status gate. The Bluesky feed
// Fixture-truth verdicts for the feed loop (CRB–CSC radical fix, PR B):
// which truth states DROP an item (the fixture never started / never will),
// which HOLD it (retry next tick), and which PASS it to the item's own
// verification. "finished" is a DROP for a KO (a kickoff after the match
// ended is stale) but a PASS for a goal/FT/HT/red (the event may be real and
// late — the item's own verification decides). The outage is the only
// fail-open, and only for goals/FTs (text-only, audit-queued).
const TRUTH_DROP_STATES = ["postponed", "cancelled", "suspended", "abandoned"];
const TRUTH_HOLD_STATES = ["not-started", "absent", "unknown"];

// emitted a complete phantom half (KO 1–0, GOAL 32', HT 1–1) for a Ligue 1
// fixture FotMob marks cancelled/postponed (matchDetails 5989893: cancelled
// true, reason postponed, started false, finished false, events []) — and the
// feed path posted the KO + HT with NO status check. The ESPN detector parks
// postponed matches as dead but does not replace the feed path, and ESPN does
// not cover alg.1. FAIL-CLOSED: unknown (FotMob down / no match / fetch
// error) holds the KO for a re-check on the next tick while fresh — a KO that
// cannot be verified never posts.
function verifyKoDecide(det, sc) { // PURE KO decision on fetched details (null = FotMob down): {v: "confirmed"|"contradicted"|"unknown", why}. Routed through fixtureTruthDecide (radical fix, PR A) so the KO verdict and the fixture-truth state can never disagree: the reason is checked FIRST (a reason-postponed fixture is contradicted even when cancelled is false), and a started=false fixture whose KO passed >15 min ago is postponed, not merely "not started".
  if (!det) return { v: "unknown", why: "U1-fotmob-down" };
  return koVerdict(fixtureTruthDecide(det, sc).state);
}
async function verifyFeedKo(env, sc, actor) { // {v, why, mid, outage?} — mirrors verifyFeedFt; FAIL-CLOSED on unknown. Routed through fixtureTruth (radical fix, PR A): a total FotMob outage is now U1-fotmob-outage + outage:true, distinct from an absent fixture (U1-no-match) — the caller holds the KO either way, but the outage is visible to the audit (design §5.3).
  try {
    const t = await fixtureTruth(env, { home: sc.home, away: sc.away, league: sc.league, actor });
    if (t.state === "absent") return { v: "unknown", why: "U1-no-match", mid: null };
    if (t.state === "unknown") return { v: "unknown", why: t.why || "U1-fotmob-down", mid: null, outage: !!t.outage };
    return { ...koVerdict(t.state), mid: t.fmId };
  } catch { return { v: "unknown", why: "U1-error", mid: null }; }
}
function koDropKey(day, home, away) { // marker claimed when a KO is DROPPED as phantom (contradicted status or score-suspect): its follow-up goal/HT is held by gate #2. Sorted pair, day-scoped, 6h TTL like the KO claims.
  const a = teamKey(home).k, b = teamKey(away).k;
  return "ko:drop:" + day + ":" + [a, b].sort().join(":");
}
async function koDropMark(env, home, away, day) { // record a dropped-phantom KO; best-effort, never throws
  try { await env.STATE.put(koDropKey(day, home, away), "1", { expirationTtl: 21600 }); } catch {}
}
async function koDroppedFor(env, sc, day) { // true when a KO for this fixture was dropped as phantom today or yesterday (UTC-midnight boundary). Never throws; a STATE failure reads as "not dropped" (fail open — a store outage must not swallow a live goal/HT; the KO gate itself already stopped the phantom KO).
  try {
    for (const d of [day, ymdShift(day, -1)]) {
      if (await env.STATE.get(koDropKey(d, sc.home, sc.away))) return true;
    }
    return false;
  } catch { return false; }
}
// ===== Mapping-health check (design §4.2) =====
// fmLgKey is a hand-maintained list that has already failed 3× (Brazil,
// LaLiga, UCL) — each time silent total blindness for a whole league. Two
// layers, run once a day (06:00 UTC, beside fixturesRun):
//   (a) STATIC: every covered league's probe name must map to its key.
//   (b) LIVE BUNDLE: today's FotMob bundle is scanned — a covered league
//       whose bundle name no longer maps is a miss (catches a FotMob rename).
// A miss is a guard-log line (lg_unmapped) per league + one summary line.
// The probes call fmLgKey(name, ccode) — NOT fmLgKey(lg.name, ...) — so the
// test-egypt-guard structural assertion ("exactly two fmLgKey(lg.name call
// sites") keeps passing.
const COVERED_LG_PROBES = [
  ["eng.1", "Premier League", "ENG"], ["esp.1", "LaLiga", "ESP"],
  ["ita.1", "Serie A", "ITA"], ["ger.1", "Bundesliga", "GER"],
  ["fra.1", "Ligue 1", "FRA"], ["sau.1", "Saudi Pro League", "KSA"],
  ["arg.1", "Liga Profesional", "ARG"], ["egy.1", "Premier League", "EGY"],
  ["alg", "Ligue 1", "ALG"], ["bra.1", "Série A", "BRA"],
  ["uefa.champions", "Champions League", "INT"],
  ["uefa.europa", "Europa League", "INT"],
  ["uefa.europa.conf", "Conference League", "INT"],
  ["uefa.nations", "UEFA Nations League", "INT"],
  ["caf.champions", "CAF Champions League", "INT"],
  ["caf.confed", "CAF Confederation Cup", "INT"],
  ["caf.nations", "Africa Cup of Nations", "INT"],
  ["caf.nations_qual", "Africa Cup of Nations Qualification", "INT"],
  ["afc.champions", "AFC Champions League Elite", "INT"],
  ["concacaf.nations", "CONCACAF Nations League", "INT"],
  ["concacaf.gold", "CONCACAF Gold Cup", "INT"],
  ["concacaf.champions", "CONCACAF Champions Cup", "INT"],
  ["fifa.worldq", "FIFA World Cup Qualification", "INT"],
  ["egy.cup", "Cup", "EGY"],
];
const MAPPING_LIVE_KEYWORDS = ["Premier League", "Champions League", "Europa League", "Conference League", "Serie A", "LaLiga", "La Liga", "Ligue 1", "Bundesliga", "Saudi Pro League", "Liga Profesional", "CAF Champions League", "CAF Confederation Cup", "Africa Cup of Nations", "AFC Champions League Elite", "CONCACAF Nations League", "CONCACAF Gold Cup", "CONCACAF Champions Cup", "UEFA Nations League", "FIFA World Cup Qualification"];
const MAPPING_LIVE_EXCLUDE = ["Two", " 2", "U17", "U19", "U20", "U21", "U23", "Youth", "Women", "Futsal"]; // "Premier League 2" is a real U21 league, not a covered league // second-tier / youth / women's variants of a covered name (e.g. "AFC Champions League Two") are NOT covered leagues
const MAPPING_CCODE_OK = new Set(["ENG", "ESP", "ITA", "GER", "FRA", "KSA", "ARG", "EGY", "ALG", "BRA", "INT"]);
async function mappingHealth(env) { // {misses:[{league, name, ccode, why}], checked} — never throws; a bundle fetch failure returns the static misses only (the static layer never depends on the network)
  const misses = [];
  for (const [want, name, ccode] of COVERED_LG_PROBES) {
    const got = fmLgKey(name, ccode);
    if (got !== want) misses.push({ league: want, name, ccode, why: "fmLgKey returned " + JSON.stringify(got) });
  }
  try {
    const b = await fmBundleCached(env, ymd(new Date()));
    for (const lg of (b?.leagues || [])) {
      const nm = String(lg?.name || ""), cc = String(lg?.ccode || "");
      if (!nm || !MAPPING_CCODE_OK.has(cc)) continue;
      if (fmLgKey(nm, cc) !== "") continue;
      if (MAPPING_LIVE_EXCLUDE.some((x) => nm.includes(x))) continue;
      if (MAPPING_LIVE_KEYWORDS.some((k) => nm.toLowerCase().includes(k.toLowerCase()))) {
        misses.push({ league: "live-bundle", name: nm, ccode: cc, why: "bundle league unmapped by fmLgKey" });
      }
    }
  } catch {}
  return { misses, checked: COVERED_LG_PROBES.length };
}
async function mappingHealthTick(env) { // daily call: one guard line per miss + one summary line; zero misses = silent. Never throws.
  try {
    const h = await mappingHealth(env);
    if (h.misses.length) {
      for (const m of h.misses) { try { await guardLog(env, "lg_unmapped", JSON.stringify(m), ["mapping"]); } catch {} }
      try { await guardLog(env, "lg_unmapped_summary", "mapping-health: " + h.misses.length + " miss(es) of " + h.checked + " probes", ["mapping"]); } catch {}
    }
    return h;
  } catch { return { misses: [], checked: 0 }; }
}
// ---- DESIGN §7.1 (PR D): posted-fixture record — one D1 row per published post, every path.
// The phantom audit (§7.2) re-checks these rows. fmId falls back to the pair key
// 'pair:<teamKey(home)>|<teamKey(away)>' when no FotMob id is known. Never throws;
// a no-op when D1 is off (the audit simply has nothing to check that day).
async function postFixtureRecord(env, rec) {
  try {
    if (!d1On(env)) return false;
    const { fmId, home, away, day, league, kind, score, postId, actor, via } = rec || {};
    if (!home || !away || !kind) return false;
    const id = fmId ? String(fmId) : ("pair:" + (teamKey(home).k || home) + "|" + (teamKey(away).k || away));
    const d = day || ymd(new Date());
    await d1Run(env, "INSERT OR REPLACE INTO posted_fixtures (fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, d, kind, postId || "", score || "", home, away, league || "", actor || "", via || "", Date.now()]);
    return true;
  } catch { return false; }
}
// ---- DESIGN §7.2 (PR D): phantom audit — re-check every post from the last 24h
// against FotMob matchDetails. Flags a phantom when the fixture is postponed /
// cancelled / abandoned / suspended, or absent, or never started, or (finished)
// the posted score contradicts FotMob's final score, or an FT was posted while the
// match was still live. On a flag: D1 phantom_flags row + guard-log 'phantom_flagged'
// WITH the post id + blocklist write + trust decrement. NEVER deletes, never
// unpublishes, never edits a caption, never re-posts. Never throws.
async function phantomAudit(env) {
  try {
    if (!d1On(env)) return { checked: 0, flagged: 0 };
    const since = Date.now() - 86400000;
    let rows = [];
    try { const r = await d1All(env, "SELECT fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at FROM posted_fixtures WHERE created_at > ? ORDER BY created_at DESC LIMIT 500", [since]); rows = (r && r.results) || []; } catch { return { checked: 0, flagged: 0 }; }
    let flagged = 0;
    for (const row of rows) {
      try {
        const home = row.home || "", away = row.away || "", league = row.league || "";
        let fmId = row.fm_id && !String(row.fm_id).startsWith("pair:") ? String(row.fm_id) : null;
        if (!fmId) { try { fmId = await fmFindMatch(env, { home, away, league }, ""); } catch { fmId = null; } }
        let truth = null;
        if (fmId) { try { const det = await fmDetails(env, fmId); truth = det ? fixtureTruthDecide(det, { home, away, league }, Date.now()) : { state: "absent", score: null, clock: null, why: "U2-absent" }; } catch { truth = null; } }
        else truth = { state: "absent", score: null, clock: null, why: "U2-absent" };
        if (!truth || truth.state === "unknown") continue; // cannot verify (outage) — never flag on an unknown
        let reason = "";
        if (TRUTH_DROP_STATES.includes(truth.state)) reason = "truth_" + truth.state;
        else if (truth.state === "absent") reason = "truth_absent";
        else if (truth.state === "not-started") reason = "truth_not_started";
        else if (truth.state === "live" && row.kind === "ft") reason = "truth_not_finished_yet";
        else if (truth.state === "finished" && (row.kind === "goal" || row.kind === "ft" || row.kind === "ht") && row.score && truth.score) {
          const want = truth.score.hs + "-" + truth.score.as;
          if (String(row.score).replace(/\u2013/g, "-") !== want) reason = "truth_score_mismatch";
        }
        if (!reason) continue;
        flagged++;
        try { await d1Run(env, "INSERT INTO phantom_flags (fm_id, day, kind, post_id, reason, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [fmId || row.fm_id || "", row.day || "", row.kind || "", row.post_id || "", reason, JSON.stringify({ post: { fmId: fmId || row.fm_id, day: row.day, kind: row.kind, postId: row.post_id, score: row.score, home, away, league, via: row.via }, truth: { state: truth.state, score: truth.score, why: truth.why }, checkedAt: new Date().toISOString() }), Date.now()]); } catch {}
        try { await guardLog(env, "phantom_flagged", (row.post_id ? "post " + row.post_id + " :: " : "") + home + " vs " + away + " (" + (row.kind || "?") + ") :: " + reason + " :: truth=" + truth.state + (truth.score ? " " + truth.score.hs + "-" + truth.score.as : ""), [row.actor || "", reason, row.post_id || ""]); } catch {}
        try { await truthBlockWrite(env, { fmId: fmId || null, home, away, day: row.day || ymd(new Date()), reason, actor: row.actor || "audit" }); } catch {}
        if (row.actor) { try { await trustDec(env, row.actor, TRUTH_TRUST_DEC_TRUTH, reason); } catch {} }
      } catch {}
    }
    // Coverage assertion: every FINISHED match in the day bundle for a covered league
    // must have an FT post row (by fmId) or an ft_skipped_<reason> guard line, else ft_missing.
    try {
      const ftIds = new Set(rows.filter((r) => r.kind === "ft").map((r) => String(r.fm_id || "")));
      let skipped = new Set();
      try { const gl = await d1GuardRead(env, 200); for (const g of gl) { if (String(g.what || "").startsWith("ft_skipped")) { for (const iss of (g.issues || [])) { if (String(iss).startsWith("fm")) skipped.add(String(iss).slice(2)); } } } } catch {}
      const days = [ymd(new Date()), ymdShift(ymd(new Date()), -1)];
      for (const d of days) {
        let bundle = null; try { bundle = await fmBundleCached(env, d); } catch { bundle = null; }
        if (!bundle) continue;
        for (const lg of (bundle.leagues || [])) {
          const lk = fmLgKey(lg.name || "", lg.ccode); if (!lk) continue; // unmapped league: the mapping-health job reports it, not the audit
          for (const m of (lg.matches || [])) {
            const st = m.status || {};
            if (!st.finished || st.cancelled) continue;
            const id = String(m.id);
            if (ftIds.has(id) || ftIds.has("fm" + id) || skipped.has(id)) continue;
            try { await guardLog(env, "ft_missing", (lg.name || "") + " :: " + (m.home?.name || "?") + " vs " + (m.away?.name || "?") + " :: finished, no FT post row and no ft_skipped marker", ["audit", "fm" + id]); } catch {}
          }
        }
      }
    } catch {}
    return { checked: rows.length, flagged };
  } catch { return { checked: 0, flagged: 0 }; }
}
// ===== API-Football second verifier (2026-11-21, Momo "اربطو") =====
// EGY_BIG3 goals get a second opinion from API-Football (Egypt PL league 233,
// CAF Champions League 12 — ids verified live 21 Nov 2026; connector doc:
// ~/workspace/custom-connectors/custom.api-football/CONNECTOR.md).
// Design (research verdict 2026-11-20 §5 + extras item 41): ONE
// GET /fixtures/events call per goal confirms scorer + minute, AFTER the
// primary source (FotMob) reports it. The goalbot knows the FotMob fixture;
// API-Football needs its own fixture id, resolved via GET /fixtures?league=
// &season=2026&date=<today> matching both teams (at most 2 calls per
// verification; budget 100/day). FAIL OPEN unless PROVEN false: a post is
// blocked ONLY when API-Football positively shows no such goal at that minute
// or a contradictory final score. The EVENT is verified (minute + team +
// score) — never the player NAME alone (transliteration differs between
// sources). The key lives in env.API_FOOTBALL_KEY; when it is absent (or the
// API errors, or the account is suspended) verification SKIPS and the goal
// posts exactly as today. Free-plan limits (verified live): no last/next
// parameters, dates only in a narrow window around today — same-day
// verification fits. NOTE 2026-11-21 ~20:20 CET: the tffh API-Football
// account was SUSPENDED by API-Sports less than an hour after creation
// (/status returns errors.access "Your account is suspended") — until the
// owner checks dashboard.api-football.com, every call returns unknown and
// the hook is dormant by design.
const AF_BASE = "https://v3.football.api-sports.io";
// 2026-11-21: API-Football account suspended — API-Sports blamed the shared
// outbound IPs of Cloudflare Workers and prescribed a dedicated outbound IP.
// The relay runs on our InstaBox sandbox (kahwa-bulletin) and egresses over
// the sandbox's own dedicated IPv6 (no NAT, not shared with other customers;
// the sandbox's shared NAT IPv4 would be the same failure mode). Verified
// live 21 Nov: /status through the relay returns the upstream suspended
// error, egress 2600:1f14:34cf:7b15:105b::13a. Flipped to true 2026-11-23
// on Momo's order: support's bot asked for the switch to the dedicated-IP
// relay (plus a follow-up message once switched) as the reinstatement
// precondition; the reinstatement request is already filed. Until the
// account is reinstated the hook stays dormant (upstream returns the
// suspended error -> fail open). Relay auth reuses env.QUOTA_KEY (already
// a Worker secret — no new binding, no new var). Fallback "skip" keeps
// verification off when the relay is down (fail open) — never falls back
// to direct shared IPs. Relay code + report:
// ~/workspace/kahwa-project/api-football-relay-2026-11-21/
const AF_RELAY_URL = "https://8787-agq4jvv5o5c5ojzem7zhgo4jqy.instabox.tech";
let AF_VIA_RELAY = true; // flipped 2026-11-23 (was false until reinstatement)
const AF_RELAY_FALLBACK = "skip"; // "direct" | "skip"
const AF_SEASON = 2026;
const AF_LEAGUE = { "egy.1": 233, "caf.champions": 12 }; // bot lg key -> API-Football league id
const AF_CAP = 8; // verifications per tick (run__0 and mustCoverTick each)
const AF_TIMEOUT_MS = 8000;
// Alias map for FotMob/feed spellings -> API-Football spellings, as
// teamKey-normalized keys (both directions). Primary matching is teamKey
// equality; aliases cover only true divergences. NOT live-verified: the
// /teams call failed (account suspended) before it returned names. An alias
// can only ever ADD a fixture match, and the events decision still needs a
// goal at min±1 for the claimed team — a wrong alias yields "unknown"
// (fail open), never a drop.
const AF_ALIAS = {
  "national bank": "national bank of egypt", "national bank of egypt": "national bank",
  "el mokawloon": "arab contractors", "arab contractors": "el mokawloon",
};
function afTrueMin(e) { return (+e?.time?.elapsed || 0) + (+e?.time?.extra || 0); } // stoppage: elapsed 90 + extra 4 -> 94 (same true-minute rule as goalMin)
function afIsGoal(e) { return !!e && e.type === "Goal" && (e.detail === "Normal Goal" || e.detail === "Penalty"); } // "Missed Penalty" is type Goal but NOT a goal; "Own Goal" attribution differs across sources — never used to confirm or contradict
function afGoalDecide(events, fixture, sc, min, team) { // PURE decision on fetched API-Football data: {v: "confirmed"|"contradicted"|"unknown", why}
  if (!events || !fixture) return { v: "unknown", why: "U1-af-down" };
  const goals = events.filter(afIsGoal);
  const hasOg = events.some((e) => !!e && e.type === "Goal" && e.detail === "Own Goal");
  const teamK = teamKey(team).k, homeK = teamKey(sc.home).k, awayK = teamKey(sc.away).k;
  const sideIs = (e, name) => afTeamMatch(e?.team?.name || "", name); // AF team = credited side for Normal Goal / Penalty; alias-aware
  const hasMatch = goals.some((g) => Math.abs(afTrueMin(g) - min) <= 1 && sideIs(g, team)); // C-AF1: a goal at min ±1 for the claimed team (any scorer name)
  const hs = +sc.hs || 0, as = +sc.as || 0; // claimed score AFTER the goal
  // Orient the AF fixture to the claimed score: AF home may be sc.away.
  const fhName = fixture?.teams?.home?.name || "", faName = fixture?.teams?.away?.name || "";
  const swapped = afTeamMatch(fhName, sc.away) && afTeamMatch(faName, sc.home);
  const oriented = (afTeamMatch(fhName, sc.home) && afTeamMatch(faName, sc.away)) || swapped;
  const fGoals = fixture?.goals || {};
  // P-AF1: finished match whose final score cannot contain the claimed goal.
  const finShort = String(fixture?.fixture?.status?.short || "");
  if (oriented && (finShort === "FT" || finShort === "AET" || finShort === "PEN")) {
    const fhh = +(swapped ? fGoals.away : fGoals.home), faa = +(swapped ? fGoals.home : fGoals.away);
    if (!Number.isNaN(fhh) && !Number.isNaN(faa) && (fhh < hs || faa < as)) return { v: "contradicted", why: "P-AF1-finished" };
  }
  // S-AF: API-Football has a LATER goal (its feed has processed past the
  // claimed minute) and no goal at min ±1 for the claimed team, and the
  // reconstructed score at min disagrees with the claimed score. An own goal
  // anywhere in the list makes the reconstruction unreliable -> unknown.
  if (!hasMatch && !hasOg) {
    const later = goals.some((g) => afTrueMin(g) > min + 1); // 2026-11-22: same ±1 tolerance as P1 above — the same goal recorded a minute later is not a "later" goal
    if (later) {
      const rh = goals.filter((g) => afTrueMin(g) <= min && sideIs(g, sc.home)).length;
      const ra = goals.filter((g) => afTrueMin(g) <= min && sideIs(g, sc.away)).length;
      if (rh !== hs || ra !== as) return { v: "contradicted", why: "S-AF-absence-later" };
    }
  }
  if (hasMatch) return { v: "confirmed", why: "C-AF1-minute-team" };
  return { v: "unknown", why: "U2-af-too-early" }; // no later event yet: AF may simply not have the goal — fail open
}
async function afFetch(env, path) { // parsed JSON or null — every failure is null (fail open). Never throws.
  try {
    if (!env || !env.API_FOOTBALL_KEY) return null;
    const sig = (typeof AbortSignal !== "undefined" && AbortSignal.timeout) ? AbortSignal.timeout(AF_TIMEOUT_MS) : undefined;
    const headers = { "x-apisports-key": env.API_FOOTBALL_KEY, "accept": "application/json" };
    if (AF_VIA_RELAY) {
      try {
        const rr = await fetch(AF_RELAY_URL + path, { headers: { ...headers, "authorization": "Bearer " + (env.QUOTA_KEY || "") }, ...(sig ? { signal: sig } : {}) });
        if (rr.ok) return await rr.json();
        return null; // relay answered (upstream status incl. suspended/429 passed through): treat as upstream answer, never fall back to direct
      } catch { if (AF_RELAY_FALLBACK !== "direct") return null; /* relay unreachable -> fall through to direct */ }
    }
    const r = await fetch(AF_BASE + path, { headers, ...(sig ? { signal: sig } : {}) });
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
async function afFixtures(env, leagueId, date) { // per-tick cached fixtures array (or null) — env is the fresh per-tick wrapper, never shared across ticks
  try {
    if (!env.__afFixtures) env.__afFixtures = new Map();
    const k = leagueId + "|" + date;
    if (!env.__afFixtures.has(k)) {
      env.__afFixtures.set(k, (async () => {
        const j = await afFetch(env, `/fixtures?league=${leagueId}&season=${AF_SEASON}&date=${date}`);
        if (!j || !Array.isArray(j.response)) return null;
        return j.response;
      })());
    }
    return await env.__afFixtures.get(k);
  } catch { return null; }
}
function afTeamMatch(a, b) { // teamKey equality, with the alias map both ways
  const ka = teamKey(a || "").k, kb = teamKey(b || "").k;
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  return AF_ALIAS[ka] === kb || AF_ALIAS[kb] === ka;
}
async function afFindFixture(env, leagueId, sc) { // {fixture, date} or null — today, then yesterday (AF date window is today±1)
  try {
    const today = ymd(new Date());
    for (const d of [today, ymdShift(today, -1)]) {
      const list = await afFixtures(env, leagueId, d);
      if (!list) continue;
      for (const f of list) {
        const fh = f?.teams?.home?.name || "", fa = f?.teams?.away?.name || "";
        if ((afTeamMatch(fh, sc.home) && afTeamMatch(fa, sc.away)) || (afTeamMatch(fh, sc.away) && afTeamMatch(fa, sc.home))) return { fixture: f, date: d };
      }
    }
  } catch {}
  return null;
}
async function afLeagueForFm(env, sc) { // AF league id for a parsed score, from the FotMob day bundle (per-tick cached — no extra HTTP): 233 Egypt PL, 12 CAF CL, null otherwise
  try {
    const hk = teamKey(sc.home).k, ak = teamKey(sc.away).k;
    if (!hk || !ak) return null;
    const today = ymd(new Date());
    for (const d of [today, ymdShift(today, -1)]) {
      const j = await fmBundleCached(env, d); if (!j) continue;
      for (const lg of (j.leagues || [])) {
        const key = fmLgKey(lg.name || "", lg.ccode);
        if (key !== "egy.1" && key !== "caf.champions") continue;
        for (const m of (lg.matches || [])) {
          const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k;
          if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) return AF_LEAGUE[key];
        }
      }
    }
  } catch {}
  return null;
}
async function verifyAfGoal(env, sc, min, team, leagueId) { // {v, why} — v "skip" when no key (caller logs af_skip, posts as today); every API failure is "unknown" (fail open)
  if (!env || !env.API_FOOTBALL_KEY) return { v: "skip", why: "af-no-key" };
  try {
    const found = await afFindFixture(env, leagueId, sc);
    if (!found) return { v: "unknown", why: "U1-af-nofixture" };
    const j = await afFetch(env, `/fixtures/events?fixture=${found.fixture?.fixture?.id}`);
    if (!j || !Array.isArray(j.response)) return { v: "unknown", why: "U1-af-error" };
    if (j.errors && Object.keys(j.errors).length) return { v: "unknown", why: "U1-af-error" }; // plan / access (incl. suspended account) / rate-limit errors
    return afGoalDecide(j.response, found.fixture, sc, min, team);
  } catch { return { v: "unknown", why: "U1-af-error" }; }
}
// ===== Cup-final detection (STEP 2, owner 2026-11-20 "الجداد فقط") =====
// A new-league cup final ALWAYS passes, whatever the two teams. The feed
// carries no round info, so the round is read live from FotMob matchDetails:
// general.matchRound === 'final' (verified live 2026-11-20 on the King Cup
// final 30 May 2025, Al Ittihad 3–1 Al Qadasiya, id 4766080; the Egypt Cup
// R16 the same day reads '1/8'). Scope is isNewLeagueCup ONLY — Algeria Cup
// stays big-vs-big (Tier B), FA Cup etc. are out of scope.
// Runs ONLY for items the gates would otherwise block (run__0 re-run), cap
// 4/tick. Returns 'final' | 'not-final' | 'unknown' (unknown = FotMob down /
// no match -> FAIL CLOSED: the caller blocks the item, guardLogs
// cupfinal_unknown, and retries next tick by holding the high-water mark).
function cupFinalRound(det) { // PURE: the round string from fetched details (null = no details)
  if (!det) return null;
  const r = String(det?.general?.matchRound ?? det?.general?.leagueRoundName ?? "").trim().toLowerCase();
  return r || null;
}
async function isCupFinal(env, sc) { // 'final' | 'not-final' | 'unknown'; per-tick cached on env
  try {
    const hk = teamKey(sc.home).k, ak = teamKey(sc.away).k;
    if (!hk || !ak) return "unknown";
    if (!env.__cupFinal) env.__cupFinal = new Map();
    const ck = [hk, ak].sort().join("|"); // orientation-free: home/away swap is the same match
    if (env.__cupFinal.has(ck)) return env.__cupFinal.get(ck);
    const mid = await fmFindMatch(env, sc);
    if (!mid) { env.__cupFinal.set(ck, "unknown"); return "unknown"; }
    const det = await fmDetails(env, mid);
    if (!det) { env.__cupFinal.set(ck, "unknown"); return "unknown"; }
    const r = cupFinalRound(det) === "final" ? "final" : "not-final";
    env.__cupFinal.set(ck, r);
    return r;
  } catch { return "unknown"; }
}
async function espnScorersFallback(env, sc, posted) {
  const lg = ESPN_FALLBACK_LG(sc.league); if (!lg) return fotmobScorersByTeams(env, sc); // 2026-11-17: no ESPN league (friendlies etc.) -> FotMob by teams, not null
  const evs = await espnEvents(env, lg, ymd(new Date()));
  const e = (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.home).k && teamKey(x.away || "").k === teamKey(sc.away).k) || (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.away).k && teamKey(x.away || "").k === teamKey(sc.home).k);
  if (!e) return fotmobScorersByTeams(env, sc); // 2026-11-17: ESPN has no such event -> FotMob by teams, not null
  if (String(e.id).startsWith("fm")) { const det = await fmDetails(env, String(e.id).slice(2)); const fb = det ? fmScorersFrom(det, sc, posted) : null; return fb || fotmobScorersByTeams(env, sc); } // FotMob id IS the FotMob match id: goals + names from matchDetails
  const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/summary?event=${e.id}`, EH)).json();
  const det = ((j.header || {}).competitions || [{}])[0].details || [];
  const goals = det.filter((d) => d && d.clock && d.clock.displayValue && d.team && d.team.displayName && d.scoringPlay !== false).map((d) => ({ min: String(d.clock.displayValue).replace(/'/g, ""), team: d.team.displayName, p: (d.participants || [])[0]?.athlete?.displayName || "", pen: d.penaltyKick === true, og: d.ownGoal === true })); // 2026-11-15: scoringPlay !== false — a card in the details list must not break the 5-goal count; 2026-11-16 (radical): keep the scorer name (ESPN summary carries it) instead of minutes-only
  if (!goals.length || goals.length !== +sc.hs + +sc.as) return fotmobScorersByTeams(env, sc); // 2026-11-17: ESPN goals incomplete -> FotMob by teams, not null
  goals.sort((a, b) => goalMin(a.min) - goalMin(b.min));
  applyPostedMinutes(goals, posted); // 2026-11-23 (item 1): posted minutes beat feed minutes
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k);
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { const k = g.p || `هدف ${g.min}'`; if (!by.has(k)) by.set(k, []); by.get(k).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => p.startsWith("هدف ") ? p : `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`); // card: short markers, same as fmScorersFrom
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => p.startsWith("هدف ") ? p : `${pl(p, team)} ${ms.join("، ")}`).join(" - "); // caption: full markers, same as fmScorersFrom
  }).filter(Boolean);
  if (!lines.length) return fotmobScorersByTeams(env, sc); // 2026-11-17: ESPN lines empty -> FotMob by teams, not null
  return { blk: `\n\n⚽ الأهداف:\n${lines.join("\n")}`, home: per[sc.home] || [], away: per[sc.away] || [] };
}
// Merged FT/HT stats card (owner 2026-11-14, deep research: no big channel posts a separate stats post — the
// stats ride on the FT/HT card itself). Reads the ESPN summary boxscore (live totals, final at the whistle —
// no official Opta revision window exists, so no wait) and returns the 6 stats per team, or null (fail-closed
// -> the caller keeps the standard FT/HT card). One fetch per FT/HT post; no KV cache (HT != FT numbers).
async function espnStatsFor(env, sc, kind) {
  const lg = ESPN_FALLBACK_LG(sc.league); if (!lg) return null;
  const evs = await espnEvents(env, lg, ymd(new Date()));
  const e = (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.home).k && teamKey(x.away || "").k === teamKey(sc.away).k) || (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.away).k && teamKey(x.away || "").k === teamKey(sc.home).k);
  if (!e) return null;
  if (String(e.id).startsWith("fm")) { const det = await fmDetails(env, String(e.id).slice(2)); return det ? fmStatsFrom(det, kind) : null; } // FotMob id IS the FotMob match id: HT stats from matchDetails — kind threads through so an FT reads Periods.All (2026-11-24 stale-stats fix)
  const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/summary?event=${e.id}`, EH)).json();
  const teams = (j.boxscore || {}).teams || [];
  const one = (t) => {
    const arr = t.statistics || [];
    const get = (n) => { const s = arr.find((x) => x.name === n); return s ? s.displayValue : null; };
    const poss = parseFloat(get("possessionPct")), pass = parseFloat(get("passPct"));
    if (poss === null || isNaN(poss) || pass === null || isNaN(pass)) return null;
    const num = (n) => { const v = get(n); return v === null ? null : String(Math.round(parseFloat(v))); };
    const shots = num("totalShots"), onT = num("shotsOnTarget"), passes = num("totalPasses"), corners = num("wonCorners");
    if ([shots, onT, passes, corners].some((v) => v === null)) return null;
    return { poss: String(Math.round(poss)), shots, onTarget: onT, passes, passPct: String(Math.round(pass * 100)), corners };
  };
  const h = teams.find((t) => t.homeAway === "home") || teams.find((t) => (t.team || {}).displayName && teamKey(t.team.displayName).k === teamKey(sc.home).k);
  const a = teams.find((t) => t.homeAway === "away") || teams.find((t) => (t.team || {}).displayName && teamKey(t.team.displayName).k === teamKey(sc.away).k);
  if (!h || !a) return null;
  const hs = one(h), as = one(a); if (!hs || !as) return null;
  return { home: hs, away: as };
}
function leagueAr(l) {
  const map = { "Premier League": "الدوري الإنجليزي", "La Liga": "الدوري الإسباني", "Serie A": "الدوري الإيطالي",
    "Bundesliga": "الدوري الألماني", "Ligue 1": "الدوري الفرنسي", "Algerian Ligue 1": "الرابطة المحترفة الأولى الجزائرية", "UEFA Champions League": "دوري أبطال أوروبا",
    "UEFA Europa League": "الدوري الأوروبي", "UEFA Europa Conference League": "دوري المؤتمر الأوروبي",
    "Saudi Pro League": "الدوري السعودي", "Brazilian Serie A": "الدوري البرازيلي", "Argentine Liga Profesional de Fútbol": "الدوري الأرجنتيني", "Liga Profesional": "الدوري الأرجنتيني", "CAF Champions League": "دوري أبطال إفريقيا", "AFC Champions League Elite": "دوري أبطال آسيا للنخبة",
    "CAF Confederation Cup": "كأس الكونفدرالية الإفريقية", "World Cup": "كأس العالم", "Friendlies": "مباراة ودية",
    "UEFA Nations League": "دوري الأمم الأوروبية", "Africa Cup of Nations": "كأس أمم إفريقيا",
    "Africa Cup of Nations - Qualification": "تصفيات كأس أمم إفريقيا", "Euro Championship": "كأس أمم أوروبا",
    "Copa America": "كوبا أمريكا", "Asian Cup": "كأس آسيا", "Arab Cup": "كأس العرب", "FIFA Arab Cup": "كأس العرب",
    "Amputee World Cup": "كأس العالم لكرة القدم للمبتورين", // 2026-11-19 v98: WAFF Amputee WC Mexico 2026 (no FotMob/ESPN coverage)
    // 2026-11-23 (sports audit): LG_EN carries prefixed names ("French
    // Ligue 1", "Italian Serie A") and the mustCover path passed them to
    // leagueAr unmapped, so its posts had no 🏆 line and no comp hashtag
    // (Marseille–Le Mans FT, De Ketelaere/Kessié goals) while feed-path
    // posts (bare names) had them. Map the LG_EN forms too.
    "English Premier League": "الدوري الإنجليزي", "Spanish La Liga": "الدوري الإسباني",
    "Italian Serie A": "الدوري الإيطالي", "German Bundesliga": "الدوري الألماني",
    "French Ligue 1": "الدوري الفرنسي",
    "CONCACAF Nations League": "دوري أمم الكونكاكاف", "CONCACAF Gold Cup": "الكأس الذهبية",
    "CONCACAF Champions Cup": "دوري أبطال الكونكاكاف", "FIFA World Cup Qualification": "تصفيات كأس العالم" };
  if (map[l]) return map[l];
  if (LG_MORE[l] !== undefined) return LG_MORE[l]; // audit 2026-10-28: domestic cups / super cups
  if (/^World Cup - Qualification/i.test(l)) return "تصفيات كأس العالم";
  if (/^Friendlies/i.test(l) && !/Women/i.test(l)) return "مباراة ودية دولية";
  return map[l] || l;
}

// user rule 2026-10-25: never mention Israel or the UAE (teams, clubs, players' clubs, leagues) on the page
const BANNED = /israel|إسرائيل|اسرائيل|emirat|إمارات|امارات|\bUAE\b|maccabi|hapoel|beitar|bnei|ironi|ashdod|haifa|tel[ -]?aviv|jerusalem|مكابي|هبوعيل|بيتار القدس|حيفا|تل ?أبيب|أشدود|al[- ]ain\b|shabab al[- ]ahli|al[- ]wahda|al[- ]jazira|sharjah|al[- ]nasr dubai|al[- ]wasl|baniyas|ajman|khor fakkan|dubai|abu dhabi|ADNOC|fujairah|kalba|al[- ]dhafra|bani yas/i;
// 2026-11-23 (sports audit, Sučić): the bare Arabic "بيتار" (Beitar) matched
// the first name of EVERY player called Petar ("بيتار سوتشيتش", "بيتار موسى"),
// so isBanned() blocked their goal posts on BOTH paths — and blocked the
// Atalanta–Inter FT too, because its scorers block names Sučić. The club is
// always rendered "بيتار القدس" (Beitar Jerusalem), so the ban now matches
// the full club name only; a player named Petar is no longer banned.
const BANNED_NO_UAE_NT = new RegExp(BANNED.source.replace("emirat|إمارات|امارات|\\bUAE\\b|", ""), "i");
let BAN_UAE_NT = false; // true only while an Asian Cup path runs with ASIAN_CUP_UAE=true
const isBanned = (s) => (BAN_UAE_NT ? BANNED_NO_UAE_NT : BANNED).test(s || "");
function _setBanUae(v) { BAN_UAE_NT = !!v; } // tests only
const uaeLive = (env, raw) => env.ASIAN_CUP === "true" && env.ASIAN_CUP_UAE === "true" && /Asian Cup/i.test(String(raw || "").split("\n").slice(0, 3).join(" ")) && !/qualif/i.test(String(raw || ""));
const uaeOk = (env, k) => env.ASIAN_CUP_UAE === "true" && (k === "afc.asian.cup" || k === "asian");
// score card image via Cloudinary text overlays (cloud l7scqr2u, base images kahwa_{type}, font Cairo@google weight 700)
let CAP_EXEMPT = false;
let CARD = null;
const cenc = (s) => encodeURIComponent(s).replace(/%2C/g, "%252C").replace(/%2F/g, "%252F");
const csz = (s, w, max, f = 0.55, min = 28) => Math.max(min, Math.min(max, Math.floor(w / (f * Math.max(1, [...s].length))))); // 2026-11-17 (radical, header overlap): Cairo (Google Fonts, 700) Arabic renders ~0.75-0.78 wide per char, not 0.55 — the old factor let long competition names render wider than their budget and collide with the baked badge/emblem. f/min are optional; defaults preserve the old behaviour everywhere else
const CARD_AR_F = 0.7; // 2026-11-21 item 9 (score band): conservative Arabic width factor for team/comp names on cards — measured on REAL Cloudinary renders, worst 0.64 (وفاق سطيف, 9 chars; the local Cairo.ttf measures 0.606, Cloudinary's Google Cairo renders ~5% wider); 0.7 = +9% margin. The old default 0.55 under-measures Arabic and let وفاق سطيف touch the score digit (real gap 10-11px on the FT card). Comp lines already pass 0.78 (safe vs 0.64) and are untouched.
const CARD_COMP_F = 0.9; // 2026-11-21 item 56a (§9 comp-line fix, Momo's order): conservative Arabic width factor for COMPETITION lines on every card (cardUrl + statsCardUrl). Measured worst on real renders is 0.64, so the old 0.78 was already above it; 0.9 is belt-and-braces (+40% over worst measured) covering Cloudinary variance + long-name shaping. The stats card additionally takes a 40px margin off its 700px budget (660 effective, below).

// ===== Crests / flags on live cards (user 2026-10-27): ESPN team logos per league, FotMob badges as the universal fallback, flagcdn for
// national teams. 2026-11-20 (universal crests): TheSportsDB is DELETED (owner order — no publication licence). A crest is used only when
// exactly one team of the source matches (normalized name or same dictionary Arabic name); both teams must have one, else the card stays
// text-only and the miss is logged in /?review=1 (kind C). ESPN lists cached 7 days in the state store (crestl:<src>); FotMob ids are
// seeded (FM_BADGE_SEED, 84 clubs) + harvested from day bundles into KV (fmid:<teamKey>, 30 d).
const CREST_LG = { "epl.goalbot.dev": ["eng.1", "eng.2"], "laliga.goalbot.dev": ["esp.1", "esp.2"], "seriea.goalbot.dev": ["ita.1", "ita.2"], "bundesliga.goalbot.dev": ["ger.1", "ger.2"], "ligue1.goalbot.dev": ["fra.1", "fra.2"], // 2nd divisions 2026-11-14: cup matches bring 2nd-tier clubs (Clermont Foot, Ligue 2 — crest-miss 2026-11-14)
  "ucl.goalbot.dev": ["uefa.champions", "uefa.europa", "uefa.europa.conf"], "caf.goalbot.dev": ["caf.champions", "caf.confed"], "brasil.goalbot.dev": ["bra.1"] };
const CREST_ALL = ["uefa.champions", "eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.europa", "arg.1", "bra.1", "caf.champions", "caf.confed", "afc.champions", "uefa.europa.conf"]; // 2026-11-26 (pre-flight): uefa.europa.conf added — restores the UECL ESPN arm on kickoffTick (actor espn, own lists EMPTY), so all 8 MEDIUM UECL KO spellings resolve instead of posting crestless; koGatePass still "small" for every UECL pairing (test §7), so no new posts // 2026-11-24: afc.champions added (AFC CL Elite) // 2026-11-20 (universal crests): bra.1 + CAF added — ESPN works for them (probed 200) but the old slice(0,2) never reached them
// FotMob badge seed map — 84 clubs (Algeria Ligue 1, Saudi Pro League, Brazil Serie A, Argentina Liga Profesional)
// Harvested 2026-11-20 from FotMob day bundles (17 days) + the Algeria league table.
// Keys are teamKey() output; values are FotMob team ids for https://images.fotmob.com/image_resources/logo/teamlogo/{id}.png
// Collision rule: one teamKey maps to one id — a collision across the 4 leagues is reported below and the FIRST id wins.
const FM_BADGE_SEED = {
  // Saudi Pro League
  "abha": 150414, // Abha
  "al ahli": 2530, // Al Ahli
  "al diriyah": 1787233, // Al Diriyah
  "al ettifaq": 101915, // Al-Ettifaq
  "al faisaly": 205687, // Al-Faisaly
  "al fateh": 177356, // Al Fateh FC
  "al fayha": 582749, // Al-Fayha
  "al hazem": 101911, // Al Hazem
  "al hilal": 2529, // Al Hilal
  "al ittihad": 8577, // Al Ittihad
  "al khaleej": 550433, // Al Khaleej
  "al kholood": 1523706, // Al Kholood
  "al nassr": 101918, // Al Nassr FC
  "al qadsiah": 101919, // Al Qadsiah
  "al riyadh": 582739, // Al Riyadh
  "al shabab": 101916, // Al Shabab
  "al taawoun": 205686, // Al-Taawoun
  // Argentina Liga Profesional
  "aldosivi": 161728, // Aldosivi
  "argentinos juniors": 10086, // Argentinos Juniors
  // Algeria Ligue 1
  "aso chlef": 101629, // ASO Chlef
  // Brazil Serie A
  "athletico paranaense": 10273, // Athletico Paranaense
  "atletico mg": 10272, // Atlético-MG
  // Argentina Liga Profesional
  "atletico platense": 10089, // Club Atlético Platense
  "atletico tucuman": 161727, // Atlético Tucumán
  // Brazil Serie A
  "bahia": 7877, // Bahia
  // Argentina Liga Profesional
  "banfield": 10087, // Banfield
  "barracas central": 213534, // Barracas Central
  "belgrano": 10092, // Belgrano
  // Algeria Ligue 1
  "belouizdad": 101633, // CR Bélouizdad
  // Argentina Liga Profesional
  "boca juniors": 10077, // Boca Juniors
  // Brazil Serie A
  "botafogo": 8517, // Botafogo
  // Argentina Liga Profesional
  "central cordoba santiago": 213596, // Central Córdoba de Santiago
  // Brazil Serie A
  "chapecoense": 197693, // Chapecoense
  "corinthians": 9808, // Corinthians
  "coritiba": 9767, // Coritiba
  "cruzeiro": 9781, // Cruzeiro
  // Algeria Ligue 1
  "cs constantine": 277392, // CS Constantine
  // Argentina Liga Profesional
  "defensa y justicia": 161730, // Defensa y Justicia
  "deportivo riestra": 298629, // Deportivo Riestra
  // Algeria Ligue 1
  "es ben aknoun": 1531341, // ES Ben Aknoun
  "es setif": 45655, // ES Sétif
  // Argentina Liga Profesional
  "estudiantes": 10094, // Estudiantes
  "estudiantes rio cuarto": 213591, // Estudiantes de Río Cuarto
  // Brazil Serie A
  "flamengo": 9770, // Flamengo
  "fluminense": 9863, // Fluminense
  // Argentina Liga Profesional
  "gimnasia lp": 10103, // Gimnasia LP
  "gimnasia mendoza": 568727, // Gimnasia Mendoza
  // Brazil Serie A
  "gremio": 9769, // Grêmio
  // Argentina Liga Profesional
  "huracan": 10081, // Huracán
  "independiente": 10078, // Independiente
  "independiente rivadavia": 161729, // Independiente Rivadavia
  "instituto": 10090, // Instituto
  // Brazil Serie A
  "internacional": 8702, // Internacional
  // Algeria Ligue 1
  "js el biar": 2121859, // JS El Biar
  "js kabylie": 101630, // JS Kabylie
  "js saoura": 316399, // JS Saoura
  // Argentina Liga Profesional
  "lanus": 10082, // Lanús
  // Algeria Ligue 1
  "mb rouissat": 1792386, // MB Rouissat
  "mc alger": 6353, // MC Alger
  "mc oran": 101636, // MC Oran
  // Brazil Serie A
  "mirassol": 163782, // Mirassol
  // Saudi Pro League
  "neom": 1699505, // Neom SC
  // Argentina Liga Profesional
  "newell s old boys": 10201, // Newell's Old Boys
  // Algeria Ligue 1
  "olympique akbou": 1660716, // Olympique Akbou
  // Brazil Serie A
  "palmeiras": 10283, // Palmeiras
  // Argentina Liga Profesional
  "racing": 10080, // Racing Club
  // Brazil Serie A
  "rb bragantino": 109705, // RB Bragantino
  "remo": 1626, // Remo
  // Argentina Liga Profesional
  "river plate": 10076, // River Plate
  "rosario central": 10084, // Rosario Central
  // UEFA Champions League — 2026-11-25 (Sabah FA/FK): FotMob id verified live (matchDetails 6106421, Sabah FK vs Barcelona; badge …/teamlogo/951893.png downloaded 200 + read visually, pink/black "SABAH 2017"). Key is "sabah" (post-"fa" teamKey) so the feed spelling "Sabah FA", ESPN/FotMob "Sabah FK" and bare "Sabah" all hit it.
  "sabah": 951893, // Sabah FK
  "san lorenzo": 10083, // San Lorenzo
  // Brazil Serie A
  "santos": 8514, // Santos
  "sao paulo": 10277, // São Paulo
  // Argentina Liga Profesional
  "sarmiento": 202757, // Sarmiento
  "talleres": 10101, // Talleres
  // Algeria Ligue 1
  "temouchent": 319205, // CR Temouchent
  // Argentina Liga Profesional
  "tigre": 89396, // Tigre
  "union": 10096, // Unión
  // Algeria Ligue 1
  "us biskra": 316409, // US Biskra
  "usm alger": 101628, // USM Alger
  "usm khenchela": 1387869, // USM Khenchela
  // Brazil Serie A
  "vasco da gama": 10276, // Vasco da Gama
  // Argentina Liga Profesional
  "velez sarsfield": 10079, // Vélez Sarsfield
  // Brazil Serie A
  "vitoria": 7733, // Vitória
};
// Aliases: worker/feed names whose teamKey differs from FotMob's short name (verified 2026-11-20 via teamKey()).
const FM_BADGE_ALIAS = {
  "estudiantes la plata": 10094, // FotMob "Estudiantes"
  "atletico mineiro": 10272, // FotMob "Atlético-MG"
  "athletico pr": 10273, // FotMob "Athletico Paranaense"
  "gimnasia la plata": 10103, // FotMob "Gimnasia LP"
  "al qadisiyah": 101919, // FotMob "Al Qadsiah"
  "al taawon": 205686, // FotMob "Al-Taawoun"
  "al hazm": 101911, // FotMob "Al Hazem"
  "central cordoba": 213596, // FotMob "Central Córdoba de Santiago"
  "platense": 10089, // FotMob "Club Atlético Platense"
  "union santa fe": 10096, // FotMob "Unión"
  "sarmiento junin": 202757, // FotMob "Sarmiento"
  "talleres cordoba": 10101, // FotMob "Talleres"
  "al ahli jeddah": 2530, // goalbot actor form of FotMob "Al Ahli"
  "al hilal saudi": 2529, // goalbot actor form of FotMob "Al Hilal"
  // 2026-11-25 (crestless-cards fix): the four FotMob exact-key misses — ESPN is up
  // tonight so these bite only on an ESPN outage, but when it bites the FotMob bundle
  // scan compares teamKeys and these never match. Ids verified LIVE 25 Nov 22:16-22:17 CET
  // from FotMob's own day bundle (matches?date=20261125) + each logo PNG fetched 200
  // (192x192): Stuttgart 10269 = "VfB Stuttgart" (match 6106253, Inter 2-0);
  // Sporting 9768 = "Sporting CP" (match 6106279, feed spells it "Sporting Lisbon");
  // PSG 9847 = "Paris Saint-Germain" (match 6106235, feed spells it "PSG");
  // Bayern 9823 = "Bayern München" (match 6106310, feed spells it "Bayern Munich").
  "stuttgart": 10269, // FotMob "VfB Stuttgart"
  "sporting lisbon": 9768, // FotMob "Sporting CP"
  "psg": 9847, // FotMob "Paris Saint-Germain"
  "bayern munich": 9823, // FotMob "Bayern München",
  // 2026-11-26 (pre-flight, Thu 26 Nov UEL/UECL): 14 entries for the teams the
  // feed spells in a form no crest arm resolves — each id verified live: the
  // club appears in FotMob's own 26 Nov day bundle + its logo PNG fetched HTTP 200.
  // "red bull salzburg"/"rb salzburg" 10013 = FotMob "Red Bull Salzburg" (feed spells
  // it "Red Bull Salzburg"; ESPN "RB Salzburg"). "plzen" 6033 = FotMob "Viktoria Plzen"
  // (feed spells it bare "Plzen"). "ferencvarosi" 8222 = FotMob "Ferencvarosi TC".
  // "ofi" 7753 = FotMob "OFI Crete" (feed bare "OFI"). "sparta praha" 10247 = FotMob
  // "Sparta Praha". "egnatia rrogozhine" 10039 = FotMob "KF Egnatia Rrogozhine".
  // "aarhus" 8071 = FotMob "AGF Aarhus". "copenhagen" 8391 = FotMob "FC Copenhagen"
  // (the dotted "F.C. København" key has NO alias on purpose — §1b was dropped after
  // the Paris collision; Copenhagen resolves via the Arabic bridge + this alias).
  // "ajax amsterdam" 8593 = FotMob "Ajax". "csu craiova" 480286 = FotMob
  // "Universitatea Craiova". "kups kuopio" 1693 = FotMob "KuPS Kuopio".
  // "sint truidense" 9997 = FotMob "Sint-Truidense". "red star belgrade" 8687 =
  // FotMob "Red Star Belgrade". Limits (documented, ESPN arm covers both): no alias
  // for "ofi crete" (key is bare "ofi") and none for "f.c. københavn".
  "red bull salzburg": 10013,
  "rb salzburg": 10013,
  "plzen": 6033,
  "ferencvarosi": 8222,
  "ofi": 7753,
  "sparta praha": 10247,
  "egnatia rrogozhine": 10039,
  "aarhus": 8071,
  "copenhagen": 8391,
  "ajax amsterdam": 8593,
  "csu craiova": 480286,
  "kups kuopio": 1693,
  "sint truidense": 9997,
  "red star belgrade": 8687,
};
const NAT_ISO = Object.fromEntries(("algeria:dz,morocco:ma,tunisia:tn,egypt:eg,libya:ly,sudan:sd,mauritania:mr,senegal:sn,mali:ml,ivory coast:ci,cote d ivoire:ci,ghana:gh,nigeria:ng,cameroon:cm,"
  + "south africa:za,dr congo:cd,congo dr:cd,congo:cg,burkina faso:bf,guinea:gn,gabon:ga,togo:tg,benin:bj,niger:ne,zambia:zm,angola:ao,kenya:ke,uganda:ug,tanzania:tz,ethiopia:et,cape verde:cv,cabo verde:cv,"
  + "equatorial guinea:gq,mozambique:mz,madagascar:mg,comoros:km,gambia:gm,the gambia:gm,sierra leone:sl,liberia:lr,zimbabwe:zw,namibia:na,botswana:bw,rwanda:rw,burundi:bi,malawi:mw,guinea bissau:gw,"
  + "central african republic:cf,chad:td,djibouti:dj,somalia:so,eritrea:er,south sudan:ss,lesotho:ls,eswatini:sz,mauritius:mu,seychelles:sc,sao tome and principe:st,"
  + "saudi arabia:sa,qatar:qa,iraq:iq,jordan:jo,syria:sy,lebanon:lb,palestine:ps,oman:om,bahrain:bh,kuwait:kw,yemen:ye,united arab emirates:ae,uae:ae,iran:ir,japan:jp,south korea:kr,korea republic:kr,"
  + "north korea:kp,china:cn,china pr:cn,australia:au,uzbekistan:uz,india:in,thailand:th,vietnam:vn,indonesia:id,malaysia:my,kyrgyzstan:kg,tajikistan:tj,"
  + "france:fr,spain:es,germany:de,italy:it,england:gb-eng,scotland:gb-sct,wales:gb-wls,northern ireland:gb-nir,republic of ireland:ie,ireland:ie,portugal:pt,netherlands:nl,belgium:be,croatia:hr,"
  + "switzerland:ch,austria:at,denmark:dk,sweden:se,norway:no,finland:fi,iceland:is,poland:pl,czechia:cz,czech republic:cz,slovakia:sk,hungary:hu,romania:ro,bulgaria:bg,serbia:rs,slovenia:si,"
  + "bosnia and herzegovina:ba,montenegro:me,north macedonia:mk,albania:al,kosovo:xk,greece:gr,turkey:tr,turkiye:tr,ukraine:ua,georgia:ge,armenia:am,azerbaijan:az,kazakhstan:kz,cyprus:cy,luxembourg:lu,"
  + "brazil:br,argentina:ar,uruguay:uy,colombia:co,chile:cl,peru:pe,ecuador:ec,paraguay:py,bolivia:bo,venezuela:ve,mexico:mx,united states:us,usa:us,canada:ca,costa rica:cr,panama:pa,jamaica:jm,honduras:hn,"
  + "el salvador:sv,guatemala:gt,haiti:ht,trinidad and tobago:tt,curacao:cw,new zealand:nz,"
  // 2026-11-14: Pakistan + Bangladesh crest-miss (FT post 122111105751518080 went out flag-less) — NAT_ISO lacked them; completed here with all
  // other missing FIFA members so no national team in any feed (AFC/CAF/UEFA/CONMEBOL/CONCACAF/WC) misses its flag again. Keys must match teamKey()
  // output (lowercase, spaces, "st"->"saint", diacritics stripped); codes are flagcdn ISO alpha-2.
  + "pakistan:pk,bangladesh:bd,nepal:np,sri lanka:lk,myanmar:mm,afghanistan:af,turkmenistan:tm,singapore:sg,philippines:ph,cambodia:kh,laos:la,lao pdr:la,brunei:bn,brunei darussalam:bn,mongolia:mn,hong kong:hk,macau:mo,macao:mo,taiwan:tw,chinese taipei:tw,maldives:mv,bhutan:bt,timor leste:tl,east timor:tl,guam:gu,"
  + "fyr macedonia:mk,macedonia:mk,bosnia:ba,faroe islands:fo,gibraltar:gi,liechtenstein:li,malta:mt,andorra:ad,san marino:sm,moldova:md,estonia:ee,latvia:lv,lithuania:lt,belarus:by,russia:ru,"
  // 2026-11-15: and-less aliases — ESPN/feed write "Bosnia-Herzegovina" (key "bosnia herzegovina"),
  // "Trinidad & Tobago" etc.; without these the flag/crest/ESPN lookups miss.
  + "bosnia herzegovina:ba,trinidad tobago:tt,saint kitts nevis:kn,antigua barbuda:ag,sao tome principe:st,saint vincent grenadines:vc,turks caicos:tc,turks caicos islands:tc,"
  + "guyana:gy,suriname:sr,"
  + "belize:bz,nicaragua:ni,dominican republic:do,cuba:cu,bermuda:bm,barbados:bb,grenada:gd,saint lucia:lc,saint vincent and the grenadines:vc,antigua and barbuda:ag,saint kitts and nevis:kn,dominica:dm,aruba:aw,bahamas:bs,puerto rico:pr,us virgin islands:vi,u s virgin islands:vi,british virgin islands:vg,cayman islands:ky,turks and caicos:tc,turks and caicos islands:tc,anguilla:ai,montserrat:ms,martinique:mq,guadeloupe:gp,french guiana:gf,sint maarten:sx,saint martin:mf,bonaire:bq,"
  // 2026-11-18 v95 (French Guiana incident): short-form aliases — the feed (ESPN/FotMob) sometimes
  // uses a short name ("Saint Vincent", "Saint Kitts", "Antigua"); without these the flag lookup
  // misses even though the full name is in NAT_ISO (teamKey drops nothing here, so the short
  // form is a DIFFERENT key). teamKey maps "st"->"saint", so these cover the "St" forms too.
  + "saint vincent:vc,saint kitts:kn,antigua:ag,"
  + "fiji:fj,papua new guinea:pg,solomon islands:sb,vanuatu:vu,new caledonia:nc,tahiti:pf,samoa:ws,american samoa:as,tonga:to,cook islands:ck,kiribati:ki,tuvalu:tv").split(",").map((x) => x.split(":")));
const NAT_ACTORS = /^(uefa|conmebol|afc|concacaf|worldcup)\.goalbot\.dev$/;
async function crestList(env, src) {
  const ck = "crestl:" + src;
  try { const c = await env.STATE.get(ck); if (c) return JSON.parse(c); } catch {}
  const L = [];
  try {
    if (src.startsWith("tsdb:")) return null; // per-team search (free key's lookup_all_teams returns a fixed sample of another league!)
    else {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${src}/teams`, { signal: AbortSignal.timeout(8000) })).json();
      for (const { team: t } of j.sports?.[0]?.leagues?.[0]?.teams || []) { const u = (t.logos || [])[0]?.href; if (u) L.push({ n: [t.displayName, t.shortDisplayName, t.name].filter(Boolean), u }); }
    }
  } catch { return null; }
  if (L.length) { try { await env.STATE.put(ck, JSON.stringify(L), { expirationTtl: 7 * 86400 }); } catch {} }
  return L.length ? L : null;
}
function crestMatch(L, name) {
  const t = teamKey(name); if (!t.k || t.women || t.youth) return null;
  const ar = teamLookup(name);
  const hit = L.filter((x) => x.n.some((n) => { const q = teamKey(n); return !q.women && !q.youth && (q.k === t.k || (ar && teamLookup(n) === ar)); }));
  const us = [...new Set(hit.map((x) => x.u))];
  return us.length === 1 ? us[0] : null;
}
// FotMob badge id for a team: seed map -> alias map -> KV harvest cache -> day-bundle scan.
// The bundle scan covers any club FotMob lists (incl. CAF opponents of Egyptian clubs and,
// since 2026-11-20, the Egyptian Premier League + Cup themselves — FotMob DOES carry them;
// league ids are season-specific, never key on them); the id is cached 30 d in KV (fmid:<teamKey>) so the scan
// runs once per club. NEVER returns a badge for a different club: "Estudiantes (RC)" maps
// to Río Cuarto, never to La Plata (teamKey alone collapses them — the raw-name check saves it).
async function fmBadgeId(env, name) {
  const raw = String(name || "");
  const k = /\(rc\)|rio cuarto/i.test(raw) ? "estudiantes rio cuarto" : teamKey(raw).k;
  if (!k) return null;
  if (FM_BADGE_SEED[k] !== undefined) return FM_BADGE_SEED[k];
  if (FM_BADGE_ALIAS[k] !== undefined) return FM_BADGE_ALIAS[k];
  try { const c = await env.STATE.get("fmid:" + k); if (c) return +c || null; } catch {}
  try {
    const today = ymd(new Date());
    for (const d of [today, ymdShift(today, -1)]) {
      const j = await fmBundleCached(env, d); if (!j) continue;
      for (const lg of (j.leagues || [])) for (const m of (lg.matches || [])) {
        for (const t of [m.home, m.away]) {
          if (t && teamKey(t.name || "").k === k && t.id) {
            try { await env.STATE.put("fmid:" + k, String(t.id), { expirationTtl: 30 * 86400 }); } catch {}
            return t.id;
          }
        }
      }
    }
  } catch {}
  return null;
}
async function crestFotmob(env, name) { // FotMob badge URL, or null — the universal fallback (2026-11-20, replaces TheSportsDB)
  const id = await fmBadgeId(env, name);
  return id ? { u: `https://images.fotmob.com/image_resources/logo/teamlogo/${id}.png` } : null;
}
async function crestFor(env, name, actor = "") {
  const t = teamKey(name || ""); if (!t.k || t.women || t.youth) return null;
  const iso = NAT_ISO[t.k]; if (iso) return { u: `https://flagcdn.com/w320/${iso}.png`, flag: true }; // a country name is never a club name in these feeds
  // 2026-11-25 (crestless-cards fix): the old `if (NAT_ACTORS.test(actor)) return null`
  // blanket kill is REMOVED. It fired for every non-national name arriving via a
  // national-team actor (uefa/conmebol/afc/concacaf/worldcup.goalbot.dev) — so any club
  // match carried by e.g. the uefa actor resolved NOTHING, crestlessing the whole
  // match. National-team names need no actor check: the NAT_ISO line above already
  // returns their flag for ANY actor. (NAT_ACTORS itself is kept, unused, so the
  // actor set stays documented; a national name missing from NAT_ISO now falls
  // through to ESPN/FotMob like any other actor — a FotMob NT badge beats no crest.)
  // 2026-11-20 (universal crests): the actor's own lists FIRST, then EVERY list in CREST_ALL
  // (the old slice(0, own.length + 2) silently dropped esp.1/ita.1/ger.1/fra.1/uefa.europa/
  // arg.1/bra.1/caf.* — La Liga/Serie A/Bundesliga/Ligue 1/UEL/Argentina/Brazil/CAF could never
  // resolve on the kickoff/manual paths), then FotMob. TheSportsDB is DELETED (owner order —
  // no publication licence; its shared key 123 also 429s and poisoned the 24 h negative cache).
  // ESPN stays first where it works.
  const own = CREST_LG[actor] || [], srcs = [...own, ...CREST_ALL.filter((x) => !own.includes(x))];
  for (const s of srcs) {
    const L = await crestList(env, s); if (!L) continue; const u = crestMatch(L, name); if (u) return { u }; }
  return crestFotmob(env, name);
}
async function cardCrests(env, card, actor) { // sets card.hcr / card.acr PER SIDE (2026-11-25 crestless-cards fix: the old all-or-nothing rule dropped BOTH crests on one miss — Liverpool's crest died with Club Brugge's)
  if (env.CARD_CRESTS === "false" || !card || !card.homeEn || !card.awayEn) return;
  try {
    const [h, a] = [await crestFor(env, card.homeEn, actor), await crestFor(env, card.awayEn, actor)];
    if (h) card.hcr = h; if (a) card.acr = a;
    for (const [n, c] of [[card.homeEn, h], [card.awayEn, a]]) if (!c) await nmReview(env, n, "C", "", "crest-miss " + actor);
  } catch {}
}
// Image verification (2026-11-19, JSK-USMA FT lost): a card URL can 400 — e.g. the
// CairoBold.ttf font missing on the new Cloudinary cloud after the 18 Nov migration (cards now use Cairo@google 700, which renders identically — see 2026-11-19 fix) —
// and the publishers throw "media fetch 400", losing the post. Verify the image
// before publishing and fall back down the chain; a broken card degrades to
// text-only — it can never kill a post again (the /img/*.jpg statics are
// proven corrupt and are NOT in any validation chain since 2026-11-25). Replaces
// warmCard (which only verified crest cards and fell back to another broken card).
async function firstGoodImage(urls) { // first URL that fetches OK as a REAL image, else ""
  // 2026-11-22 (FT-miss radical): the /img/*.jpg fallbacks on the monobb host are
  // CORRUPT — a UTF-8 text round-trip replaced the JPEG header with U+FFFD
  // (verified live: goal/ft/ko/var/pen all start EF BF BD; ht/red return "[]").
  // They pass a content-type check (server claims image/jpeg) but every real
  // validator rejects them (Zernio 207, Hermoso 422 "not a JPEG") — so a post
  // that falls back to them dies on ALL media legs (Mbappe pen 39'). Magic
  // bytes are the only honest check: JPEG FF D8 FF or PNG 89 50 4E 47.
  const isImg = (b) => b && b.length > 8 && ((b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47));
  let definiteFail = false; // a fetch completed with a definite non-image result — after that, a budget error means "unknown", not "first URL untested"
  for (const u of urls) {
    if (!u) continue;
    for (const v of [u, u.replace("/q_87/", "/q_86/")]) {
      try { const r = await fetch(v, { signal: AbortSignal.timeout(15000) }); if (!r.ok || !/image/.test(r.headers.get("content-type") || "")) { definiteFail = true; continue; } const buf = new Uint8Array(await r.arrayBuffer()); if (isImg(buf)) return v; definiteFail = true; } catch (e) {
        // 2026-11-25 (subrequest-budget fix): a budget error on the FIRST validation attempt is an unrun check, not a failed image — rethrow the ORIGINAL error (isPreSendErr matches it, same as the publish legs) so the caller can post with the URL unvalidated instead of going text-only (the Nusa cardless post, 2026-11-24 21:56Z). After a definite failure, a budget error just ends the chain ("").
        if (isPreSendErr(e) && !definiteFail) throw e;
        if (isPreSendErr(e)) return "";
      }
    }
  }
  return "";
}
function crestLayers(c) { // inside the score band, at the outer ends; names move inward
  // 2026-11-25 (crestless-cards fix): per-side — a missing side emits no layer
  // instead of the whole call assuming both crests exist (the old caller gated on
  // hcr && acr, so one miss dropped the resolved side's layer too).
  const one = (cr, g) => cr.flag
    ? `l_fetch:${b64u(cr.u)},w_118,h_80,c_fit,r_8/fl_layer_apply,g_${g},x_38,y_198`
    : `l_fetch:${b64u(cr.u)},w_112,h_112,c_pad,b_rgb:00000000/fl_layer_apply,g_${g},x_38,y_198`;
  return [...(c.hcr ? [one(c.hcr, "east")] : []), ...(c.acr ? [one(c.acr, "west")] : [])];
}
// OFFICIAL LOGOS FIRST (user rule 2026-10-28 01:27 «الأولوية للرسمي دائما اذا كان لا يضر الصفحة»): every card about an African CLUB competition
// carries that competition's OFFICIAL logo (CAF CL = kahwa_br/cxl_cafcl, Confederation Cup = kahwa_logo_cafcc from Wikipedia, CAF Super Cup =
// kahwa_br/cxl_cafsc). Our gold Africa emblem (kahwa_caf_emblem) is only the fallback for a CAF key without an official file, or forced by CAF_EMBLEM=true.
// Detected by ESPN league id (CAF_LG), exact feed league name (CAF_LG_NAMES) or cx logo key (CAF_LOGO_KEYS). Extra placements off: CAF_MARKS=false.
const CAF_EMB_ID = "kahwa_caf_emblem";
const CAF_OFFICIAL = { cafcl: "kahwa_br:cxl_cafcl", cafcc: "kahwa_logo_cafcc", cafsc: "kahwa_br:cxl_cafsc" };
const CAF_LG_KEY = { "caf.champions": "cafcl", "caf.confed": "cafcc", "caf.super_cup": "cafsc", "caf.nations_qual": "cafnq" };
const CAF_NAME_KEY = { "CAF Champions League": "cafcl", "CAF Confederation Cup": "cafcc", "CAF Super Cup": "cafsc", "Africa Cup of Nations - Qualification": "cafnq" };
const CAF_LG = new Set(Object.keys(CAF_LG_KEY));
const CAF_LG_NAMES = new Set(Object.keys(CAF_NAME_KEY));
const CAF_LOGO_KEYS = new Set(["cafcl", "cafcc", "cafsc", "cafnq"]);
let CAF_EMB_ON = true; // extra CAF placements (live corner, lineup, bracket, fallback card)
let CAF_FORCE_EMB = false; // CAF_EMBLEM=true -> our emblem instead of the official logos (emergency only)
const cafLayerId = (key) => (!CAF_FORCE_EMB && CAF_OFFICIAL[key]) ? CAF_OFFICIAL[key] : CAF_EMB_ID;
const cafMarkL = (key, w, g, x, y) => `l_${cafLayerId(key)},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`;
const cafEmbL = (w, g, x, y) => `l_${CAF_EMB_ID},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`;
function cardUrl(type, c) {
  const L = [];
  const t = (txt, size, col, g, x, y) => L.push(`l_text:Cairo@google_${size}_700:${cenc(guardText(txt, true).text)},co_rgb:${col}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const hcr = !!c.hcr, acr = !!c.acr; // 2026-11-25 (crestless-cards fix): per-side — each name is sized by ITS OWN crest, so a single-sided card keeps the resolved crest + the tight name budget on that side and the wide budget on the missing side
  if (hcr || acr) L.push(...crestLayers(c));
  if (c.lg) { if (type === "red") t(c.lg, csz(c.lg, 960, 34, CARD_COMP_F, 20), "FFD400", "north", 0, 160); else if (type === "ft") { const S = csz(c.lg, 920, 44, CARD_COMP_F, 30); t(c.lg, S, "FFD400", "north", 0, 225 - Math.round(S / 2)); } else t(c.lg, csz(c.lg, 520, 34, CARD_COMP_F, 20), "FFD400", "north", 80, 48); } // 2026-11-21 item 56a (§9): comp lines sized with CARD_COMP_F (0.9, was 0.78) — the same under-measure family as the Sétif score-band defect; the 520px budget is the geometric guard (badge ends ~335, emblem starts ~906) // history: 2026-11-21 dev-1 (owner approved 00:28 CET): FT comp name 44px on the baked navy band (base kahwa_ft_dev1, band y 180-270, centre 225) — the old 21px line was lost over the bright roof panels // 2026-11-17 v75 (radical, Momo "الكتابة الفوق متداخلة"): standard bases carry a ~320px KAHWA badge (ends ~335), so the header sits centred at 620 in the 520px gap to the CAF emblem (starts ~906). 2026-11-17 v82 (Momo: red-card header hidden behind the pill): the kahwa_br/kahwa_red base carries a ~610px-wide pill (ends ~655) — the v75 header at y=48 sits UNDER it and only "مبار" peeks out. On red cards the competition line moves BELOW the pill (y=160, centred at 540, budget 960); the band 160-480 is empty on the red base and a CAF emblem (ends y=152) never reaches it
  // 2026-11-21 item 9 (score band): team names sized with CARD_AR_F + geometric guard budgets — home digit right edge 646 (120px tabular digits centred at 612); no-crest name right edge 1010 → max width 1010-646-20 = 344 (budget 330); crest name right edge 912 → max 246 (budget 245). Away mirrors (digit left edge 434). Do NOT move the scores (±72) — that shifts the score box on every card.
  if (c.home) t(c.home, hcr ? csz(c.home, 245, 56, CARD_AR_F) : csz(c.home, 330, 64, CARD_AR_F), "FFFFFF", "east", hcr ? 168 : 70, 200);
  if (c.away) t(c.away, acr ? csz(c.away, 245, 56, CARD_AR_F) : csz(c.away, 330, 64, CARD_AR_F), "FFFFFF", "west", acr ? 168 : 70, 200);
  if (type !== "ko") { t(String(c.hs), 120, "FFD400", "center", 72, 195); t(String(c.as), 120, "FFD400", "center", -72, 195); }
  if (c.hsc || c.asc) {
    const n = Math.max((c.hsc || "").split("\n").length, (c.asc || "").split("\n").length);
    const longest = Math.max(...[c.hsc, c.asc].join("\n").split("\n").map((x) => [...x].length));
    const fs = Math.max(20, Math.min(36, Math.floor(165 / (n * 1.55)), Math.floor(440 / (0.5 * Math.max(1, longest)))));
    const st = (txt, g, al) => txt && L.push(`l_text:Cairo@google_${fs}_700_${al}_line_spacing_-4:${cenc(guardText(txt, true).text)},co_rgb:FFD400/fl_layer_apply,g_${g},x_70,y_845`);
    st(c.hsc, "north_east", "right"); st(c.asc, "north_west", "left");
  } else if (c.sub && c.sub !== c.lg) t(c.sub, csz(c.sub, 960, type === "goal" ? 64 : 58), type === "goal" ? "FFD400" : "FFFFFF", type === "ko" ? "north" : "center", 0, type === "ko" ? 850 : type === "red" ? 360 : 390); // 2026-11-16 (radical, Somalia-Ghana KO): never render the same string twice — the KO sub IS the league (sub: lg), already shown at the top (y=48). Skipping it removes the duplicated league line (top gold + bottom white) Momo flagged as "الكتابة فوق بعضها". Goal scorer lines never equal lg, so they still render. KO: g_north y=850 (absolute) — g_center y=390 rendered centred at 540+390=930, its bottom (959) collided with the date line at y=958 (Sudan-Senegal KO card 2026-11-16); y=850 leaves a 50 px gap above the date. 2026-11-17 v82 (Momo: red-card image never said which team): the red sub (player+team+minute, set by toArabic) renders at g_center y=360 (centre 900) — the red base's score box ends at y≈960, so the default y=390 (centre 930) would sit flush against the box's bottom border; y=360 leaves a 31px gap above it and 76px below the scores (end ≈795)
  if (type === "ko" && c.dt) t(c.dt, csz(c.dt, 960, 24), "FFFFFF", "north", 0, 958); // KO fixture line: date + three clocks
  if (type === "ft" && c.pp) L.unshift(...ppLayers(c.pp));
  if (c.caf && CAF_EMB_ON) L.push(cafMarkL(c.caf === true ? "" : c.caf, 124, "north_east", 50, 28));
  const base = (type === "ht" || type === "red") ? `kahwa_br/kahwa_${type}` : (type === "ft" ? "kahwa_ft_dev1" : `kahwa_${type}`); // ht + red bases live under kahwa_br/ (unsigned preset forces the folder); 2026-11-21 dev-1: FT base carries the baked navy comp band (kahwa_ft untouched, rollback = point back)
  return `https://res.cloudinary.com/l7scqr2u/image/upload/${L.join("/")}/q_87/${base}.jpg`;
}
// Merged FT/HT stats card (owner 2026-11-14): one card carrying score + scorers + the 6-row stats table,
// on the kahwa_br/kahwa_stats_pro3 base (blue number cells + white numbers, scorer line under the score
// band). Caller uses it ONLY when c.stats exists AND both teams have crests (hcr/acr); otherwise the
// standard cardUrl above. Geometry verified against the rendered pro3 sample (merged-ft.jpg, 2026-11-14).
// 2026-11-23 stats-scorer radical fix, DESIGN v2 (Momo: "شوف حل جذري بعد بحث عميق وطبقه").
// v1 (multi-line, ls -4, block growing up from y448) is DEAD: real renders proved the
// line pitch is 1.75*fs, not 0.9*fs (the round-2 plain-card pitch measurement was wrong —
// the pitch experiment stats-exp1/exp2.jpg proves BOTH formats pitch 49px at fs 28, and
// 38px at fs 22: the pitch is a Cairo font property, natural line height ~= 1.89*fs).
// v1's 4-line block ran y334-507: line 2 struck through by the gold rule (y404-408), line 4
// inside the first stats row. The fix: CHOOSE the pitch via a dynamic line_spacing and
// place the block where it fits — see STATS-SCORER-RADICAL-FIX-2026-11-23.md (design v2).
// Measured model (real renders): box pitch = 1.89*fs + line_spacing; ink height ~= 0.93*fs;
// ink top ~= box top (+0-1px); per-line glyph variation shifts ink tops by up to ~4px.
// Dynamic ls = -round(0.7*fs) gives pitch ~= 1.19*fs, gap ~= 0.24*fs (lines never touch).
// Placement (by nMax = max(home, away) line counts, shared fs so both sides match):
//   nMax <= 1: the OLD single line at y416, untouched (it never broke the canvas).
//   nMax == 2: Zone A, above the gold rule (y336-403, inside the blue name box under the
//     team name), fs 28, yTop 336 — worst-case block 64px, ink bottom <= 400, rule clear.
//   nMax >= 3: Zone C, below the stats table (y900-1018), bottom-aligned at 1008 so the
//     worst case (+4px) still clears the footer at 1018; per-side yTop (each side's own
//     line count). Still per-side (home left, away right) — the owner rule "scorer under
//     HIS team" is about left/right, and both zones keep it.
// Caps (unreachable in practice, close the proof): 40 chars/entry (truncate + "…"),
// 7 lines/side (8th+ folded into "…+N" — a 7-goal game is the rarest case).
function statsScorerLayout(hsc, asc) { // -> {home, away, nMax, longest, zone, fs?, ls?, yTopHome?, yTopAway?} | null (no scorers)
  const split = (s) => String(s || "").split(/\n|، /).map((x) => x.trim()).filter(Boolean); // real data is "\n"-joined (worker.js:2104); old fixtures join with "، " — split both, so a pre-joined string can never become one overflowing line
  const capEntry = (s) => { const cp = [...s]; return cp.length > 40 ? cp.slice(0, 40).join("") + "…" : s; }; // 40-char cap: a "Name minute" entry is ~35 max; the cap only binds pathological input
  const capLines = (arr) => { if (arr.length <= 7) return arr.map(capEntry); const kept = arr.slice(0, 7).map(capEntry); kept[6] = kept[6] + "…+" + (arr.length - 7); return kept; }; // 7-line cap: Zone C fits 7 lines at fs >= 12 (see fsV below); 8+ goals by one team is a once-a-season event
  const home = capLines(split(hsc)), away = capLines(split(asc));
  const nMax = Math.max(home.length, away.length);
  if (!nMax) return null;
  const longest = Math.max(1, ...[...home, ...away].map((x) => [...x].length));
  if (nMax === 1) return { home: home.join("\n"), away: away.join("\n"), nMax, longest, zone: "single" }; // caller renders the old single line; entries <= 40 chars are untouched, so real renders are byte-identical to today
  const fsH = Math.floor(470 / (CARD_AR_F * longest)); // horizontal: width ~= 0.64*len*fs <= 470 (0.7 factor is conservative vs measured worst 0.64)
  const lsFor = (f) => -Math.round(0.7 * f); // dynamic line_spacing: pitch ~= 1.19*fs at any size
  const blockH = (n, f) => (n - 1) * 1.19 * f + 0.95 * f; // nominal block height (ink top of line 1 to ink bottom of line n); worst case +4px (per-line glyph variation)
  if (nMax === 2) {
    const fs = Math.max(12, Math.min(28, fsH));
    return { home: home.join("\n"), away: away.join("\n"), nMax, longest, zone: "A", fs, ls: lsFor(fs), yTopHome: 336, yTopAway: 336 };
  }
  const fsV = Math.floor(106 / (1.19 * (nMax - 1) + 0.95)); // worst-case block (nMax-1)*1.19*fs + 4 + 0.95*fs <= 110 (Zone C is 118px: y900-1018)
  const fs = Math.max(12, Math.min(28, fsV, fsH));
  const yTop = (n) => 1008 - Math.round(blockH(Math.max(1, n), fs)); // bottom-align each side at 1008 (worst case 1012, footer at 1018)
  return { home: home.join("\n"), away: away.join("\n"), nMax, longest, zone: "C", fs, ls: lsFor(fs), yTopHome: yTop(home.length), yTopAway: yTop(away.length) };
}
function statsCardUrl(type, c) {
  const L = [];
  const t = (txt, size, col, g, x, y) => L.push(`l_text:Cairo@google_${size}_700:${cenc(guardText(txt, true).text)},co_rgb:${col}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  t(type === "ft" ? "نهاية المباراة" : "نهاية الشوط الأول", 84, "FFFFFF", "north", 0, 40);
  if (c.lg) t(c.lg, csz(c.lg, 660, 28, CARD_COMP_F, 20), "FFD400", "north", 0, 135); // 2026-11-21 item 56a (§9): comp line sized with CARD_COMP_F (0.9, was CARD_AR_F 0.7 in item 9) on a 660px effective budget (700 minus 40px margin), min 20 so a long name actually shrinks instead of pinning at the 28 floor — a long comp name can no longer crowd the crest row at y=200 (comp bottom ≤163, 37px gap)
  const fl = (cr, g) => { if (!cr || !cr.u) return; L.push(cr.flag ? `l_fetch:${b64u(cr.u)},w_118,h_80,c_fit,r_8/fl_layer_apply,g_${g},x_176,y_200` : `l_fetch:${b64u(cr.u)},w_84,h_84,c_fit/fl_layer_apply,g_${g},x_176,y_200`); };
  fl(c.hcr, "north_west"); fl(c.acr, "north_east");
  if (c.home) t(c.home, csz(c.home, 250, 32, CARD_AR_F, 20), "FFFFFF", "north", -305, 295); // 2026-11-21 item 9: min 20 (was 28) so a 24-char name (النادي الرياضي القسنطيني) shrinks to fit its 250px blue box instead of spilling outside it
  if (c.away) t(c.away, csz(c.away, 250, 32, CARD_AR_F, 20), "FFFFFF", "north", 305, 295);
  const SS = (String(c.hs).length > 1 || String(c.as).length > 1) ? 84 : 140; // 2026-11-23 stats-scorer fix: two-digit scores at 140px overlap the dash by 17px (measured, round 3) — shrink both scores AND the dash to 84 (same R2-3 value as the plain FT card: "10" ~= 83px wide, ~18px clear of the shrunken dash; dash centre stays (540,290))
  t(String(c.hs), SS, "FFD400", "center", -72, -250); t("-", SS, "FFFFFF", "center", 0, -250); t(String(c.as), SS, "FFD400", "center", 72, -250);
  // owner 2026-11-16: scorer under HIS team, not centred in the middle — home scorers under the home (left) box, away scorers under the away (right) box (matches cardUrl's split).
  // 2026-11-23 stats-scorer radical fix, design v2 (see statsScorerLayout above): 1 scorer keeps
  // the old single line at y416 (never broke); 2 scorers go above the gold rule (Zone A, ls -20);
  // 3+ go below the stats table (Zone C, bottom-aligned). The joined one-liner is gone.
  const sc = statsScorerLayout(c.hsc, c.asc);
  if (sc) {
    if (sc.zone === "single") {
      if (sc.home) t(sc.home, csz(sc.home, 400, 30, CARD_AR_F), "FFD400", "north", -305, 416);
      if (sc.away) t(sc.away, csz(sc.away, 400, 30, CARD_AR_F), "FFD400", "north", 305, 416);
    } else {
      const scL = (txt, x, yTop) => txt && L.push(`l_text:Cairo@google_${sc.fs}_700_center_line_spacing_${sc.ls}:${cenc(guardText(txt, true).text)},co_rgb:FFD400/fl_layer_apply,g_north,x_${x},y_${yTop}`);
      scL(sc.home, -305, sc.yTopHome); scL(sc.away, 305, sc.yTopAway);
    }
  }
  const rows = [["الاستحواذ (%)", c.stats.home.poss, c.stats.away.poss], ["التسديدات", c.stats.home.shots, c.stats.away.shots], ["على المرمى", c.stats.home.onTarget, c.stats.away.onTarget], ["التمريرات", c.stats.home.passes, c.stats.away.passes], ["دقة التمرير (%)", c.stats.home.passPct, c.stats.away.passPct], ["الركنيات", c.stats.home.corners, c.stats.away.corners]];
  rows.forEach(([label, h, a], r) => { const y0 = 455 + r * 75; t(label, 30, "FFFFFF", "north", 0, y0 + 22); t(String(h), 40, "FFFFFF", "north", -395, y0 + 17); t(String(a), 40, "FFFFFF", "north", 395, y0 + 17); });
  if (c.caf && CAF_EMB_ON) L.push(cafMarkL(c.caf === true ? "" : c.caf, 70, "north", 0, 920));
  return `https://res.cloudinary.com/l7scqr2u/image/upload/${L.join("/")}/q_87/kahwa_br/kahwa_stats_pro3_ftr.jpg`;
}
// ===== Emerald card swap (2026-11-24, Momo order: Sports card templates -> the new agent-final emerald kit; legacy kept as backup behind a MANUAL flip only) =====
// Route: HYBRID — static PIL bases (uploaded to Cloudinary, root-level public_ids
// kahwa_emerald_<template>) + Cloudinary text/crest overlays for dynamic data.
// Geometry: kit specs spec-k1/k2/k3.json, ABSOLUTE 1080 coords; conversion to
// Cloudinary gravity offsets: g_center x = x_abs - 540, y = y_abs - H/2 (H = 1080
// for square templates, 1350 for lineups); rm anchor -> g_east x = 1080 - x_abs.
// Bases are 4320px (4320x5400 lineups) and are delivered at w_1080 with a .jpg
// suffix (Cloudinary converts the PNG base).
// CARD_TEMPLATE env var: unset or "emerald" -> emerald (default, active on
// deploy); "legacy" -> the exact pre-swap cardUrl/statsCardUrl paths. The flip
// is read per card build and is NEVER triggered automatically.
// LOUD FAIL: any emerald render failure logs emerald_card_fail (guardLog) and
// degrades to the existing failed-card behaviour (text-only post) — a legacy
// card is NEVER built as a substitute, so the page can never mix identities.
// End-round/standings: the hybrid route is BLOCKED (291-387 layers) — the table card is rendered
// by POST /render-table instead (emeraldEndroundCard, 2026-11-24). A failed end-round card logs
// emerald_endround_fail + posts text-only; leagues with no ENDROUND_ZONES config still go
// text-only + emerald_endround_blocked.
const EMERALD_ON = (env) => !env || env.CARD_TEMPLATE !== "legacy";
const EM_BASE = { goal: "kahwa_emerald_goal", ht: "kahwa_emerald_halftime", red: "kahwa_emerald_redcard", ko: "kahwa_emerald_kickoff", fixture: "kahwa_emerald_fixture", statistics: "kahwa_emerald_statistics", ft: "kahwa_emerald_fulltime", lineups: "kahwa_emerald_lineups", var: "kahwa_emerald_var" };
const VAR_CARD = "kahwa_emerald_var"; // 2026-11-26 (VAR card slot, Momo order): the exact Cloudinary public_id the other AI must deliver the VAR-cancellation template as — kind "var" renders over this base; a missing template -> text-only + guardLog "var_card_missing", never a goal/legacy card.
const EM_ACCENT = "kahwa_emerald_accent"; // 8x8 solid #35E5A0 — statistics fill bar
const EM_PAL = { AC: "35E5A0", SUB: "AED0C1", WH: "F2FBF7", RED: "F23D53" };
const EM_AR_F = 0.64; // Arabic width factor for emerald pre-fitting: measured worst 0.64 on real Cloudinary renders (legacy CARD_AR_F 0.7 is belt-and-braces for the old bases; the kit max-widths assume real Cairo metrics)
const EM_LAT_F = 0.55; // Latin/digit width factor
// mm-anchored text (kit anchor mm): centre at (x_abs, y_abs) on an H-tall canvas
const emT = (L, txt, size, col, x, y, H = 1080, mw = 0, f = EM_AR_F, wt = 700) => { if (txt === undefined || txt === null || txt === "") return; const s = mw ? csz(String(txt), mw, size, f, 20) : size; L.push(`l_text:Cairo@google_${s}_${wt}:${cenc(guardText(String(txt), true).text)},co_rgb:${col}/fl_layer_apply,g_center,x_${x - 540},y_${y - Math.round(H / 2)}`); }; // wt: Cloudinary Cairo accepts 700 and 900 (950/1000 fall back or fail — probed 2026-11-24); kit hero weights are 800-950, 900 is the closest usable
// rm-anchored text (kit anchor rm): right edge at x_abs, vertical centre y_abs
const emTR = (L, txt, size, col, x, y, H = 1080, mw = 0, f = EM_AR_F) => { if (txt === undefined || txt === null || txt === "") return; const s = mw ? csz(String(txt), mw, size, f, 20) : size; L.push(`l_text:Cairo@google_${s}_700:${cenc(guardText(String(txt), true).text)},co_rgb:${col}/fl_layer_apply,g_east,x_${1080 - x},y_${y - Math.round(H / 2)}`); };
// crest/flag centred at (cx, cy), size px (flag: same width, 2:3 height)
const emCrest = (L, cr, cx, cy, size, H = 1080) => { if (!cr || !cr.u) return; L.push(cr.flag ? `l_fetch:${b64u(cr.u)},w_${size},h_${Math.round(size * 2 / 3)},c_fit,r_6/fl_layer_apply,g_center,x_${cx - 540},y_${cy - Math.round(H / 2)}` : `l_fetch:${b64u(cr.u)},w_${size},h_${size},c_pad,b_rgb:00000000/fl_layer_apply,g_center,x_${cx - 540},y_${cy - Math.round(H / 2)}`); };
// shared Preview chrome: competition line (dynamic on every Preview template)
const emComp = (L, lg) => { if (lg) emT(L, lg, 27, EM_PAL.SUB, 540, 190, 1080, 970, CARD_COMP_F); };
// scorestrip contents (K1 family: goal y=843, red y=841) — home LEFT, away RIGHT (kit order; legacy had them mirrored)
function emScorestrip(L, c, y) {
  emCrest(L, c.hcr, 133, y, 90); emCrest(L, c.acr, 947, y, 90);
  emT(L, c.home, 41, EM_PAL.WH, 282, y, 1080, 180); emT(L, c.away, 41, EM_PAL.WH, 790, y, 1080, 230);
  emT(L, String(c.hs), 66, EM_PAL.WH, 470, y, 1080, 0, EM_LAT_F); emT(L, "-", 43, EM_PAL.WH, 540, y, 1080, 0, EM_LAT_F); emT(L, String(c.as), 66, EM_PAL.WH, 610, y, 1080, 0, EM_LAT_F);
}
// structured goal/red fields (set by toArabic next to CARD.sub; the sub-parse
// below is only a fallback for cards built elsewhere)
function emGoalOf(c) { // -> {min (digits only), player, team, side, own} | null
  if (c.goal) return { min: String(c.goal.min || "").replace(/'$/, ""), player: c.goal.player || "", team: c.goal.team || "", side: c.goal.side || "left", own: !!c.goal.own };
  const sub = String(c.sub || "");
  const sideOf = (t) => (t === c.home ? "left" : t === c.away ? "right" : "left");
  let m = sub.match(/^(.*?)\s*\((.+?)\)\s*في الدقيقة\s*(\d+(?:\+\d+)?)/);
  if (m) return { min: m[3], player: m[1], team: m[2], side: sideOf(m[2]), own: false };
  m = sub.match(/^هدف عكسي\s*—\s*(.*?)\s*لصالح\s*(.+?)\s*في الدقيقة\s*(\d+(?:\+\d+)?)/);
  if (m) return { min: m[3], player: m[1], team: m[2], side: sideOf(m[2]), own: true };
  m = sub.match(/^(.+?)\s*في الدقيقة\s*(\d+(?:\+\d+)?)/);
  if (m) return { min: m[2], player: "", team: m[1], side: sideOf(m[1]), own: false };
  return null;
}
function emRedOf(c) { // -> {min (exactly as stored, WITH apostrophe), player, team, reason} | null
  if (c.red) return { min: c.red.min, player: c.red.player || "", team: c.red.team || "", reason: c.red.reason || "طرد مباشر" };
  const m = String(c.sub || "").match(/^(.*?)\s*\((.+?)\)\s*في الدقيقة\s*(\d+(?:\+\d+)?)/);
  if (!m) return null;
  return { min: m[3] + "'", player: m[1], team: m[2], reason: "طرد مباشر" };
}
function emeraldCardUrl(kind, card, opts = {}) { // sync; throws on unknown kind / missing goal-red data — callers treat a throw as a loud emerald failure (never legacy)
  const base = (opts && opts.base) || EM_BASE[kind];
  if (!base) throw new Error("emerald: no template for kind " + kind);
  const c = card || {}, L = [];
  const sc = (txt, size, col, x, y, mw, f) => emT(L, txt, size, col, x, y, 1080, mw, f); // centred text (Latin digits)
  if (kind === "goal") {
    emComp(L, c.lg);
    const g = emGoalOf(c);
    if (!g) throw new Error("emerald: goal card without scorer/minute");
    sc(g.min, 166, EM_PAL.AC, 210, 548, 300, EM_LAT_F);
    emCrest(L, g.side === "right" ? c.acr : c.hcr, 929, 465, 100); // K1 correction: emblem of the SCORING side, not always left
    emTR(L, g.player, 78, EM_PAL.WH, 969, 570, 1080, 530);
    emTR(L, g.team, 42, EM_PAL.AC, 969, 680, 1080, 530);
    emScorestrip(L, c, 843);
  } else if (kind === "var") {
    // 2026-11-26 (VAR card slot): sibling of the goal card over the kahwa_emerald_var
    // base. Layer positions are the goal-kit's until the other AI delivers the VAR
    // template design. Player line ONLY from CARD.goal (emGoalOf) — the retraction
    // path carries no goal data, so it renders minute + standing score only; NEVER
    // invent a player name from the retraction key. The minute comes from CARD.min,
    // set by toArabic's VARX branch. Never throws on missing goal data: a VAR card
    // with just the score strip is still the correction's card.
    emComp(L, c.lg);
    const g = emGoalOf(c);
    if (g) {
      sc(g.min, 166, EM_PAL.AC, 210, 548, 300, EM_LAT_F);
      emCrest(L, g.side === "right" ? c.acr : c.hcr, 929, 465, 100);
      emTR(L, g.player, 78, EM_PAL.WH, 969, 570, 1080, 530);
      emTR(L, g.team, 42, EM_PAL.AC, 969, 680, 1080, 530);
    } else {
      const vmin = String(c.min || "").replace(/'$/, "");
      if (/^\d+(\+\d+)?$/.test(vmin)) sc(vmin, 166, EM_PAL.AC, 210, 548, 300, EM_LAT_F);
    }
    emScorestrip(L, c, 843);
  } else if (kind === "ht") {
    emComp(L, c.lg);
    emCrest(L, c.hcr, 243, 562, 130); emCrest(L, c.acr, 837, 562, 130);
    sc(String(c.hs) + " - " + String(c.as), 150, EM_PAL.WH, 540, 693, 890, EM_LAT_F);
    emT(L, c.home, 44, EM_PAL.WH, 243, 852, 1080, 340); emT(L, c.away, 44, EM_PAL.WH, 837, 852, 1080, 340);
  } else if (kind === "red") {
    emComp(L, c.lg);
    const r = emRedOf(c);
    if (!r) throw new Error("emerald: red card without player/minute");
    sc(r.min, 64, EM_PAL.WH, 178, 756, 230, EM_LAT_F); // K1 correction: red minute EXACTLY as stored, WITH apostrophe (goal minute is stripped)
    emTR(L, r.player, 81, EM_PAL.WH, 987, 502, 1080, 630);
    emTR(L, r.team, 47, EM_PAL.SUB, 987, 614, 1080, 630);
    emTR(L, r.reason, 45, EM_PAL.RED, 987, 709, 1080, 630);
    emScorestrip(L, c, 841);
  } else if (kind === "ko") {
    emComp(L, c.lg);
    emCrest(L, c.hcr, 235, 627, 123); emCrest(L, c.acr, 845, 627, 123);
    sc(String(c.hs) + " - " + String(c.as), 144, EM_PAL.WH, 540, 724, 900, EM_LAT_F);
    emT(L, c.home, 43, EM_PAL.WH, 235, 862, 1080, 330); emT(L, c.away, 43, EM_PAL.WH, 845, 862, 1080, 330);
  } else if (kind === "ft") {
    emT(L, c.lg, 42, EM_PAL.WH, 540, 263, 1080, 930, 0.55); // comp slot is wide with no tight neighbour — 0.55 tracks the kit's real-metric fit (measured: 31-char comp fits at 42)
    const st = c.status || "نهاية المباراة";
    if (st === "نهاية المباراة") emT(L, st, 137, EM_PAL.WH, 540, 435, 1080, 0, EM_AR_F, 900); // constant string: measured with the kit font — fits at 137 unshrunk (714px @ w400, ~800px @ w700 < 938); the 0.64 factor shrank it to 104. wt 900 (kit 950 — Cloudinary caps at 900, probed: 836px wide vs 778px @ 700)
    else emT(L, st, 137, EM_PAL.WH, 540, 435, 1080, 938, 0.5, 900);
    const ftEmb = (cr, cx) => { if (!cr) return; if (cr.flag) emCrest(L, cr, cx, 669, 148); else emCrest(L, cr, cx, 667, 136); }; // kit flag fallback: 148x98 at top y=620 (centre 669)
    ftEmb(c.hcr, 208); ftEmb(c.acr, 874);
    emT(L, c.home, 43, EM_PAL.WH, 208, 757, 1080, 256); emT(L, c.away, 43, EM_PAL.WH, 874, 757, 1080, 256);
    const ss = (v) => csz(String(v), 142, 153, EM_LAT_F, 20);
    emT(L, String(c.hs), ss(c.hs), EM_PAL.WH, 449, 692, 1080, 0, EM_LAT_F);
    emT(L, "-", 88, EM_PAL.WH, 540, 692, 1080, 0, EM_LAT_F);
    emT(L, String(c.as), ss(c.as), EM_PAL.WH, 635, 692, 1080, 0, EM_LAT_F);
    emT(L, "أخبار الكرة لحظة بلحظة", 34, EM_PAL.WH, 708, 987, 1080, 0, EM_AR_F, 800); // constant string: measured 310px @ w400, fits at 34 unshrunk; kit weight 800
  } else throw new Error("emerald: no template for kind " + kind);
  return `https://res.cloudinary.com/l7scqr2u/image/upload/w_1080/${L.join("/")}/q_87/${base}.jpg`;
}
function varCardUrl(card) { // the VAR card slot. Builds via the existing emerald path; the kahwa_emerald_var template does not exist yet (other AI delivers it), so emeraldCardUrl() throws "no template" today and this returns "" — the post then goes text-only + var_card_missing. NEVER a legacy football card, NEVER a broken image (the caller verifies with firstGoodImage).
  try { return emeraldCardUrl("var", card || {}); } catch { return ""; }
}
function emeraldStatsCardUrl(kind, card, opts = {}) { // 07-statistics: score + 4 stat rows (possession/shots/on-target/corners). The live merged FT/HT stats card has no emerald equivalent — this standalone card replaces it (see cardImageFor); passes/passPct leave the card.
  const base = (opts && opts.base) || EM_BASE.statistics;
  if (!base) throw new Error("emerald: no statistics base");
  const c = card || {};
  if (!c.stats || !c.stats.home || !c.stats.away) throw new Error("emerald: statistics card without stats");
  const L = [];
  emComp(L, c.lg);
  emCrest(L, c.hcr, 140, 435, 77); emCrest(L, c.acr, 940, 435, 77);
  emT(L, c.home, 32, EM_PAL.WH, 298, 435, 1080, 200); emT(L, c.away, 32, EM_PAL.WH, 780, 435, 1080, 250);
  emT(L, String(c.hs) + " - " + String(c.as), 46, EM_PAL.WH, 540, 435, 1080, 230, EM_LAT_F);
  const rows = [
    ["الاستحواذ", String(c.stats.home.poss) + "%", String(c.stats.away.poss) + "%", parseFloat(c.stats.home.poss) || 0, parseFloat(c.stats.away.poss) || 0],
    ["التسديدات", String(c.stats.home.shots), String(c.stats.away.shots), parseFloat(c.stats.home.shots) || 0, parseFloat(c.stats.away.shots) || 0],
    ["على المرمى", String(c.stats.home.onTarget), String(c.stats.away.onTarget), parseFloat(c.stats.home.onTarget) || 0, parseFloat(c.stats.away.onTarget) || 0],
    ["الركنيات", String(c.stats.home.corners), String(c.stats.away.corners), parseFloat(c.stats.home.corners) || 0, parseFloat(c.stats.away.corners) || 0],
  ];
  rows.forEach(([label, lv, rv, ln, rn], i) => {
    const y = 548 + i * 104;
    emT(L, lv, 55, EM_PAL.AC, 142, y, 1080, 150, EM_LAT_F);
    emT(L, rv, 55, EM_PAL.WH, 938, y, 1080, 150, EM_LAT_F);
    emT(L, label, 31, EM_PAL.WH, 540, y - 8, 1080, 520);
    const w = (ln + rn) > 0 ? Math.round(560 * ln / (ln + rn)) : 0; // fill bar: accent overlay over the baked track (K2 condition)
    if (w > 0) L.push(`l_${EM_ACCENT},w_${w},h_7,c_fill/fl_layer_apply,g_north,x_${260 + Math.round(w / 2) - 540},y_${y + 30}`);
  });
  return `https://res.cloudinary.com/l7scqr2u/image/upload/w_1080/${L.join("/")}/q_87/${base}.jpg`;
}
function emZone(iso, tz) { // -> {hm: "HH:MM", day: "YYYY-MM-DD"} in tz
  const d = new Date(iso);
  return {
    hm: new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d),
    day: new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d),
  };
}
function emeraldFixtureCard(f, opts = {}) { // 04-fixture — NO live caller today (UNWIRED); f = {home, away, homeEn, awayEn, lg, fixtureUtc, hcr, acr}
  const base = (opts && opts.base) || EM_BASE.fixture;
  if (!base) throw new Error("emerald: no fixture base");
  if (!f || !f.fixtureUtc) throw new Error("emerald: fixture card without fixtureUtc");
  const L = [];
  emComp(L, f.lg);
  const gmt = emZone(f.fixtureUtc, "UTC");
  emT(L, gmt.hm, 160, EM_PAL.WH, 540, 482, 1080, 940, EM_LAT_F);
  emT(L, "GMT", 38, EM_PAL.AC, 540, 604, 1080, 300, EM_LAT_F);
  emCrest(L, f.hcr, 135, 736, 95); emCrest(L, f.acr, 945, 736, 95);
  emT(L, f.home, 48, EM_PAL.WH, 315, 736, 1080, 240); emT(L, f.away, 48, EM_PAL.WH, 765, 736, 1080, 300);
  emT(L, "VS", 33, EM_PAL.AC, 540, 736, 1080, 0, EM_LAT_F);
  for (const [x, label, tz] of [[218, "GMT", "UTC"], [540, "KSA", "Asia/Riyadh"], [862, "الجزائر", "Africa/Algiers"]]) {
    const z = emZone(f.fixtureUtc, tz);
    emT(L, z.hm, 43, EM_PAL.WH, x, 852, 1080, 260, EM_LAT_F);
    emT(L, label, 29, EM_PAL.SUB, x, 900, 1080, 285);
    if (z.day > gmt.day) emT(L, "اليوم التالي", 18, EM_PAL.SUB, x, 925, 1080, 285);
  }
  return `https://res.cloudinary.com/l7scqr2u/image/upload/w_1080/${L.join("/")}/q_87/${base}.jpg`;
}
function emeraldLineupLayers(d) { // PURE: d = {lg, home:{en,ar,formation,coach,hcr,xi:[{n,j,pos}]}, away:{...}, date} — xi grouped by POSRANK inside, source (tactical) order kept within each group; names/coach already Arabic
  const H = 1350, L = [];
  emT(L, d.lg, 27, EM_PAL.SUB, 540, 190, H, 970, CARD_COMP_F);
  for (const [s, x1, x2] of [[d.home, 55, 526], [d.away, 554, 1025]]) {
    emCrest(L, s.hcr, x1 + 37, 434, 37, H);
    emTR(L, s.ar, 31, EM_PAL.AC, x2 - 18, 433, H, x2 - x1 - (s.hcr ? 96 : 40));
    if (s.formation) emTR(L, s.formation, 28, EM_PAL.WH, x2 - 18, 477, H, 300, EM_LAT_F);
    const xi = [...(s.xi || [])].sort((a, b) => (POSRANK[a.pos] ?? 9) - (POSRANK[b.pos] ?? 9)); // STABLE (ES2019): within a group the input (source/tactical) order is kept — the kit never re-sorts by jersey (trial defence: 14,23,42,6)
    let r = 0, prevGi = -1; // y(r) = 522 + 37r + 12*gi(r); label on each group's first player
    for (const p of xi) {
      const gi = POSRANK[p.pos] ?? 3, y = 522 + 37 * r + 12 * gi;
      emT(L, String(p.j), 24, EM_PAL.AC, x2 - 34, y, H, 52, EM_LAT_F);
      emTR(L, p.n, 25, EM_PAL.WH, x2 - 74, y, H, 279);
      if (gi !== prevGi) emT(L, POSGRP_AR[gi], 19, EM_PAL.SUB, x1 + 47, y, H, 80);
      prevGi = gi; r++;
    }
    if (s.coach) emT(L, "المدرب: " + s.coach, 24, EM_PAL.SUB, Math.round((x1 + x2) / 2), 1060, H, x2 - x1 - 38);
  }
  const gmt = emZone(d.date, "UTC"); // kit trial-data order: Algeria, GMT, KSA
  for (const [x, label, tz] of [[218, "الجزائر", "Africa/Algiers"], [540, "غرينتش", "UTC"], [862, "السعودية", "Asia/Riyadh"]]) {
    const z = emZone(d.date, tz);
    emT(L, z.hm, 34, EM_PAL.WH, x, 1136, H, 220, EM_LAT_F);
    emT(L, label + (z.day > gmt.day ? " | اليوم التالي" : ""), 24, EM_PAL.SUB, x, 1181, H, 302);
  }
  return L;
}
async function emeraldLineupsUrl(env, d) { // -> Cloudinary URL (chained via xurlBig when >5.8K chars); throws on build/upload failure
  const data = { ...d, home: { ...d.home }, away: { ...d.away } };
  try { data.home.hcr = await crestFor(env, d.home.en); } catch { data.home.hcr = null; }
  try { data.away.hcr = await crestFor(env, d.away.en); } catch { data.away.hcr = null; }
  return xurlBig("lineups", emeraldLineupLayers(data), "kahwa_emerald_lineups", "w_1080");
}
// ===== Emerald end-round table card (2026-11-24, Momo order: the end-round card MUST exist like the others) =====
// Route: the hybrid Cloudinary route is BLOCKED for tables (291-387 layers), so the table BODY is
// rendered as ONE transparent PNG by POST /render-table on the kahwa-bulletin machine, uploaded
// once via the existing unsigned preset, and composited as a single l_fetch-style layer over the
// static end-round base + title/comp/zones-legend text layers (~4 layers, one URL). Column headers
// + the form footer legend are BAKED in the base (spec-k3 §09-end-round), so they need no layers.
// Base public_ids are the Stage-2 uploads (kahwa_emerald_endround / _tall) — NOT the
// kahwa_emerald_09-end-round name from REPORT-K3, which 404s on Cloudinary (verified 24 Nov).
// Auth: env.ENDROUND_RENDER_KEY (Worker secret, set by the parent from Infisical — NEVER in code).
// LOUD FAIL: any failure here throws; callers log emerald_endround_fail + post TEXT-ONLY, NEVER a
// legacy card (Momo's correction). Legacy standings stay behind MANUAL CARD_TEMPLATE=legacy only.
const ENDROUND_RENDER_URL = "https://8788-agq4jvv5o5c5ojzem7zhgo4jqy.instabox.tech/render-table";
const ENDROUND_BASE = { std: "kahwa_emerald_endround", tall: "kahwa_emerald_endround_tall" };
// Zones per league, with EXPLICIT colours (the endpoint defaults 1st=green, 2nd=RED, 3rd=amber,
// which would paint the ALG Confederation Cup zone red). ARG notes are empty on ESPN, so zones
// come from the competition rules (Wikipedia 2026 AFA format: top 8 per group reach the Round
// of 16; no relegation zone in these tables). ALG zones verified vs foot-africa + scoreaxis.
const ENDROUND_ZONES = {
  "arg.1": [{ start: 1, end: 8, color: "#35E5A0", label: "تأهل لثمن النهائي" }],
  alg: [{ start: 1, end: 2, color: "#35E5A0", label: "دوري أبطال إفريقيا" }, { start: 3, end: 3, color: "#F2B705", label: "كأس الكونفدرالية" }, { start: 14, end: 16, color: "#F23D53", label: "الهبوط" }],
};
function endroundZonesFromNotes(rows, uefa) { // endpoint zones from ESPN note.description, mirroring t2Layers' contiguous-run rule (domestic: only the top non-relegation run + the bottom relegation run; UEFA: every contiguous run). Returns [{start, end, color, label}].
  const zid = rows.map((r) => T2_ZONES.find((z) => z[0].test(r.note || "")) || null);
  const N = rows.length, runs = [];
  const collect = (from, to) => { for (let i = from; i <= to;) { const z = zid[i]; if (!z) { i++; continue; } let j = i; while (j + 1 <= to && zid[j + 1] && zid[j + 1][1] === z[1]) j++; runs.push({ start: i + 1, end: j + 1, color: "#" + z[3], label: z[2] }); i = j + 1; } };
  if (uefa) collect(0, N - 1);
  else { let top = 0; while (top < N && zid[top] && !/^r/.test(zid[top][1])) top++; let bot = N - 1; while (bot >= 0 && zid[bot] && /^r(el|po)/.test(zid[bot][1])) bot--; collect(0, top - 1); collect(bot + 1, N - 1); }
  return runs;
}
async function emeraldEndroundCard(env, o) { // o = {lgAr, zone (Arabic letter or ""), rnd, payload:{league, round, rows, zones}} -> Cloudinary URL; THROWS on any failure (endpoint, PNG, upload) — the caller loud-fails, never falls back
  const key = env && env.ENDROUND_RENDER_KEY;
  if (!key) throw new Error("emerald_endround: no ENDROUND_RENDER_KEY");
  const rows = o.payload.rows || [];
  if (rows.length < 2 || rows.length > 24) throw new Error("emerald_endround: bad row count " + rows.length);
  let r;
  try { r = await fetch(ENDROUND_RENDER_URL, { method: "POST", headers: { "content-type": "application/json", "authorization": "Bearer " + key }, body: JSON.stringify(o.payload), signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw new Error("emerald_endround: render-table fetch failed: " + String(e && e.message || e).slice(0, 60)); }
  if (!r.ok) throw new Error("emerald_endround: render-table HTTP " + r.status);
  if (!/image/.test(r.headers.get("content-type") || "")) throw new Error("emerald_endround: render-table non-image response");
  const buf = new Uint8Array(await r.arrayBuffer());
  if (!(buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) throw new Error("emerald_endround: render-table bad PNG");
  const h = await sha16(JSON.stringify(o.payload));
  const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", `kahwa_br/endround_${h}`); fd.append("file", new Blob([buf], { type: "image/png" }), "table.png");
  let j = {};
  try { const ur = await fetch("https://api.cloudinary.com/v1_1/l7scqr2u/image/upload", { method: "POST", body: fd, signal: AbortSignal.timeout(30000) }); j = await ur.json().catch(() => ({})); } catch (e) { throw new Error("emerald_endround: cloudinary upload failed: " + String(e && e.message || e).slice(0, 60)); }
  if (!j.public_id) throw new Error("emerald_endround: cloudinary upload no public_id");
  const H = rows.length > 20 ? 1620 : 1350, base = rows.length > 20 ? ENDROUND_BASE.tall : ENDROUND_BASE.std, L = [];
  L.push(`l_${String(j.public_id).replace(/\//g, ":")},w_1080,h_${H},c_fit/fl_layer_apply,g_center,x_0,y_0`); // the table-body PNG, exactly canvas-sized, centred over the base
  emT(L, `نهاية الجولة ${o.rnd}`, 93, EM_PAL.WH, 540, 295, H, 970); // full title as ONE layer (kit: round number embedded in the RTL title, so its x depends on the baked words' width)
  emT(L, o.lgAr + (o.zone ? ` · المجموعة ${o.zone}` : ""), 27, EM_PAL.SUB, 540, 190, H, 970, CARD_COMP_F);
  const legend = (o.payload.zones || []).map((z) => z.label).filter(Boolean).join(" | ");
  if (legend) emT(L, legend, 20, EM_PAL.SUB, 540, H - 204, H, 950);
  return `https://res.cloudinary.com/l7scqr2u/image/upload/w_1080/${L.join("/")}/q_87/${base}.jpg`;
}
async function endroundArNames(env, rows) { // rows [{id, en}] -> Map en -> verified Arabic name; unverified -> the English displayName (never a guessed Arabic name). Same bar as t2Standings: T2_NAMES/tr first, resolveNames for Latin/{{ leftovers.
  const out = new Map(), need = [];
  for (const r of rows) { const a = (r.id && T2_NAMES[r.id]) || tr(r.en); if (/{{|[A-Za-z]/.test(a)) need.push(r); else { const g = guardText(a, true); out.set(r.en, g.block ? r.en : g.text); } }
  if (need.length) {
    try { const { got, how } = await resolveNames(need.map((r) => "T" + r.en), env);
      for (const r of need) { const a = got["T" + r.en]; out.set(r.en, (!a || /[A-Za-z]/.test(a) || /translit/i.test(how?.["T" + r.en] || "")) ? r.en : a); } }
    catch { for (const r of need) out.set(r.en, r.en); }
  }
  return out;
}
async function endroundForm(env, lg, rows) { // -> Map en -> oldest-first form string ("DWWDD") or null. ARG only (ESPN schedule via fixed t2Form); ALG has no form source — all null, never invented.
  const m = new Map(rows.map((r) => [r.en, null]));
  if (lg !== "arg.1") return m;
  const T = { rows: rows.filter((r) => r.id).map((r) => ({ id: r.id, P: r.g })) };
  try { await t2Form(env, { lg }, T); } catch { return m; }
  for (const r of rows) { const f = T.form && T.form[r.id]; if (f) m.set(r.en, [...f].reverse().join("")); } // t2Form stores newest-first; the kit wants OLDEST first (leftmost)
  return m;
}
async function endroundCrest(env, lg, row) { // crest URL per row, or "" (endpoint draws the EDGE ellipse outline). ARG: the ESPN logo href already in hand. ALG: FotMob teamlogo via the seeded FM_BADGE_SEED (all 16 present) — never a live FotMob lookup, never an invented crest.
  if (lg === "arg.1") return row.logo || "";
  if (lg === "alg") { try { const c = await crestFotmob(env, row.en); return c ? c.u : ""; } catch { return ""; } }
  return row.logo || "";
}
function endroundPayload(lg, rnd, rows, ar, form, crest, zones) { // rows: standingsRun full rows {r, en, g, W, D, L, GF, GA, GD, PTS} -> the /render-table request JSON (same shape as endround-real-tables/*.json)
  return { league: lg, round: rnd,
    rows: rows.map((r) => ({ rank: r.r, team: ar.get(r.en) || r.en, played: r.g, W: r.W, D: r.D, L: r.L, GF: r.GF, GA: r.GA, GD: r.GD, pts: r.PTS ?? r.p, form: form.get(r.en) ?? null, ...(crest.get(r.en) ? { crestUrl: crest.get(r.en) } : {}) })),
    zones };
}
async function endroundPayloadFromT2(env, C, T) { // T2 (t2Standings-shape) rows -> /render-table payload; form from T.form (reversed to oldest-first), crests = ESPN logo (dark variant via T2_DARK), zones from ESPN notes
  // 2026-11-25 (Momo order): UEFA league-phase tables have 36 rows — emeraldEndroundCard's
  // 24-row guard throws on them, so the 25 Nov UCL standings post went text-only. The card shows
  // the TOP 12 rows only (AS reference): slice the UEFA payload here; zones are computed from the
  // FULL 36 rows via endroundZonesFromNotes then clipped to ranks 1-12 (1-8 R16 + 9-12 playoff),
  // which equals the zones computed on the sliced rows (test proves it). The 24-row guard still
  // applies to the sliced payload (<=12 rows). ARG/ALG are never UEFA and stay untouched.
  const uefa = !!C.uefa;
  const full = T.rows;
  const zonesFull = endroundZonesFromNotes(full, uefa);
  const zones = uefa ? zonesFull.filter((z) => z.start <= 12).map((z) => ({ ...z, end: Math.min(z.end, 12) })) : zonesFull;
  const rows = (uefa ? full.slice(0, 12) : full).map((r) => ({ rank: r.rank, team: r.ar || r.en, played: r.P, W: r.W, D: r.D, L: r.L, GF: r.GF, GA: r.GA, GD: r.GD, pts: r.PTS,
    form: T.form && T.form[r.id] ? [...T.form[r.id]].reverse().join("") : null,
    ...(r.logo ? { crestUrl: T2_DARK.has(r.id) ? `https://a.espncdn.com/i/teamlogos/soccer/500-dark/${r.id}.png` : r.logo } : {}) }));
  return { league: C.lg, round: T.n, rows, zones };
}
// 2026-11-24 emerald swap: ONE image builder for the three match-card call sites
// (feed, kickoff, must-cover). Emerald (default): only emerald variants in the
// chain (the /img/ statics are proven corrupt — never in any chain since
// 2026-11-25); a failed emerald card NEVER falls back to
// a legacy card — it degrades to text-only (image "") with a guardLog
// emerald_card_fail, per the existing failed-card behaviour of each call site.
// Legacy (CARD_TEMPLATE=legacy): the exact pre-swap chains, byte-identical.
// Stats: the call sites run the merged-stats gate exactly as before and pass
// the legacy `merged` URL; in emerald mode the same card.stats drives the
// standalone statistics card instead. A pre-set card.stats is used directly.
// pen kind has NO emerald template in the kit -> text-only + guardLog. var HAS the
// VAR_CARD slot (kahwa_emerald_var, 2026-11-26); a missing template logs var_card_missing.
async function cardImageFor(env, kind, card, actor, dry, merged, ar = "") {
  const em = EMERALD_ON(env);
  if (!em) {
    let image = merged || cardUrl(kind, card);
    if (!dry) { const plain = { ...card }; delete plain.hcr; delete plain.acr; delete plain.stats; const crestUrl = image; try { image = await firstGoodImage([image, cardUrl(kind, plain)]); } catch (e) { if (isPreSendErr(e)) { await guardLog(env, "card_validate_budget", ar, [actor, kind]); } else throw e; } // 2026-11-25 (crestless-cards fix): the crest card failed validation and the chain fell to the crestless variant — RETRY the crest card once (Cloudinary fetch is idempotent; a transient fetch failure must not cost both crests). Best-effort only: a failed retry keeps the crestless card, never blocks the post.
      if ((card.hcr || card.acr) && image && !image.includes("l_fetch:")) { try { const retry = await firstGoodImage([crestUrl]); if (retry) image = retry; } catch (e) { if (isPreSendErr(e)) await guardLog(env, "card_validate_budget", ar, [actor, kind]); } }
      if ((card.hcr || card.acr) && image && !image.includes("l_fetch:")) await guardLog(env, "crest_card_fail", ar, [actor, kind]); } // 2026-11-25 (subrequest-budget fix): the /img/*.jpg statics are proven corrupt — never in the chain; a budget error keeps the (unvalidated) first URL + a loud log instead of text-only.
    return image;
  }
  if (kind !== "goal" && kind !== "ht" && kind !== "red" && kind !== "ko" && kind !== "ft" && kind !== "var" && kind !== "potw" && kind !== "totw") { await guardLog(env, "emerald_card_fail", ar, [actor, kind, "no-emerald-template"]); return ""; }
  if (kind === "var") { // 2026-11-26 (VAR card slot): its own branch so a missing template logs var_card_missing, never emerald_card_fail — and never the goal card, never legacy, never a broken image
    const image = varCardUrl(card);
    if (!image) { await guardLog(env, "var_card_missing", ar, [actor, kind]); return ""; }
    if (dry) return image;
    const plain = { ...card }; delete plain.hcr; delete plain.acr;
    const noCrest = varCardUrl(plain);
    let good;
    try { good = await firstGoodImage([image, noCrest]); }
    catch (e) { if (isPreSendErr(e)) { await guardLog(env, "card_validate_budget", ar, [actor, kind]); return image; } throw e; } // same budget rule as the goal path: an unrun check posts WITH the (unvalidated) card instead of text-only
    if (!good) { await guardLog(env, "var_card_missing", ar, [actor, kind, "firstGoodImage-empty"]); return ""; }
    if ((card.hcr || card.acr) && good && !good.includes("l_fetch:")) { try { const retry = await firstGoodImage([image]); if (retry) good = retry; } catch (e) { if (isPreSendErr(e)) await guardLog(env, "card_validate_budget", ar, [actor, kind]); } }
    if ((card.hcr || card.acr) && !good.includes("l_fetch:")) await guardLog(env, "emerald_crest_fail", ar, [actor, kind]);
    return good;
  }
  if (kind === "potw" || kind === "totw") { // 2026-11-26 (weekly awards): own branch so a missing template logs potw/totw_card_missing, never emerald_card_fail — and never a legacy card, never a broken image (mirror of the "var" branch above)
    const image = kind === "potw" ? potwCardUrl(card) : totwCardUrl(card);
    if (!image) { await guardLog(env, kind + "_card_missing", ar, [actor, kind]); return ""; }
    if (dry) return image;
    const plain = { ...card }; delete plain.hcr; delete plain.acr;
    const noCrest = kind === "potw" ? potwCardUrl(plain) : totwCardUrl(plain);
    let good;
    try { good = await firstGoodImage([image, noCrest]); }
    catch (e) { if (isPreSendErr(e)) { await guardLog(env, "card_validate_budget", ar, [actor, kind]); return image; } throw e; } // same budget rule as the goal path: an unrun check posts WITH the (unvalidated) card instead of text-only
    if (!good) { await guardLog(env, kind + "_card_missing", ar, [actor, kind, "firstGoodImage-empty"]); return ""; }
    if ((card.hcr || card.acr) && good && !good.includes("l_fetch:")) { try { const retry = await firstGoodImage([image]); if (retry) good = retry; } catch (e) { if (isPreSendErr(e)) await guardLog(env, "card_validate_budget", ar, [actor, kind]); } }
    if ((card.hcr || card.acr) && !good.includes("l_fetch:")) await guardLog(env, "emerald_crest_fail", ar, [actor, kind]);
    return good;
  }
  try {
    const stats = (card && card.stats) || null; // set by the call site's merged-stats gate (same fetch as legacy); a pre-set card.stats is used directly (tests)
    const image = (stats && (kind === "ht" || kind === "ft")) ? emeraldStatsCardUrl(kind, card) : emeraldCardUrl(kind, card);
    if (dry) return image;
    const plain = { ...card }; delete plain.hcr; delete plain.acr; // plain keeps stats: the no-crest variant is the same template without emblems
    const noCrest = (stats && (kind === "ht" || kind === "ft")) ? emeraldStatsCardUrl(kind, plain) : emeraldCardUrl(kind, plain);
    let good;
    try { good = await firstGoodImage([image, noCrest]); }
    catch (e) { if (isPreSendErr(e)) { await guardLog(env, "card_validate_budget", ar, [actor, kind]); return image; } throw e; } // 2026-11-25 (subrequest-budget fix): the /img/*.jpg statics are proven corrupt — never in the chain; a budget error posts WITH the (unvalidated) card instead of text-only (the Nusa cardless post).
    if (!good) { await guardLog(env, "emerald_card_fail", ar, [actor, kind, "firstGoodImage-empty"]); return ""; }
    // 2026-11-25 (crestless-cards fix): the crest card failed validation and the
    // chain fell to the crestless variant — RETRY the crest card once (Cloudinary
    // fetch is idempotent; a transient fetch failure must not cost both crests).
    // Best-effort only: a failed retry keeps the crestless card (still posts) and
    // the emerald_crest_fail log below still fires. No retry when good is "" (both
    // URLs failed — that is the text-only path, and F9 pins its fetch count).
    if ((card.hcr || card.acr) && good && !good.includes("l_fetch:")) { try { const retry = await firstGoodImage([image]); if (retry) good = retry; } catch (e) { if (isPreSendErr(e)) await guardLog(env, "card_validate_budget", ar, [actor, kind]); } }
    if ((card.hcr || card.acr) && !good.includes("l_fetch:")) await guardLog(env, "emerald_crest_fail", ar, [actor, kind]);
    return good;
  } catch (e) { await guardLog(env, "emerald_card_fail", ar, [actor, kind, String(e && e.message || e).slice(0, 80)]); return ""; }
}
// ---------- FIFA ranking (owner 2026-11-15: post the ranking every time FIFA
// publishes a new one; Momo waits for the OFFICIAL 18 Nov 2026 release, NOT
// the live/unofficial projection). PRIMARY source (owner 2026-11-15, "ركبو
// في البوت"): FIFA's own FDCP API — found by JS-chunk analysis, verified live
// 2026-11-15, NO auth/key: the schedule endpoint serves the official table
// (211 teams) and the ranking page's _next/data JSON gives lastUpdateDate +
// the current schedule id. GATE: before publication the schedule endpoint
// serves the LIVE table, so a post is allowed ONLY when lastUpdateDate flips
// to a new edition date — the DATE, never the table, decides. FALLBACK leg:
// the Wikipedia module (official, structured, free) — any FIFA failure falls
// back to it, fail-closed. NOTE: the OLD api.fifa.com /api/v3/rankings path
// is STALE (Jul 2026) and ignores dateId — do NOT use it; the live path is
// /api/v3/fifarankings/rankings/rankingsbyschedule. FIFA publishes ~5-6x/year,
// NOT strictly monthly; the Worker detects a new release by polling
// lastUpdateDate, whatever the date. Schedule-id pattern (validated):
// FRS_Male_Football_<previous-edition-date>, e.g. the 18 Nov 2026 edition is
// FRS_Male_Football_20261007 — but the id is ALWAYS read from the _next/data
// JSON, never hardcoded. Card base: kahwa_br/kahwa_ranking
// (1080x1080, title + footer baked in; rows + date as text layers).
const FIFA_RANK_WIKI_API = "https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=Module:SportsRankings/data/FIFA_World_Rankings&rvprop=content&rvslots=main&format=json&formatversion=2";
const FIFA_MONTHS_EN = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
const FIFA_MONTHS_AR = ["", "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const FIFA_ARAB_TEAMS = ["Morocco", "Egypt", "Tunisia", "Algeria", "Saudi Arabia", "Qatar", "Iraq", "Jordan", "United Arab Emirates", "Oman", "Bahrain", "Kuwait", "Lebanon", "Syria", "Palestine", "Libya"];
function fifaDateStr(d) { // {day, month, year} -> {iso:"2026-10-07", ar:"7 أكتوبر 2026"}
  const m = FIFA_MONTHS_EN[d.month] || 0;
  return { iso: `${d.year}-${String(m).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`, ar: `${d.day} ${FIFA_MONTHS_AR[m] || d.month} ${d.year}` };
}
const FIFA_RANK_PAGE = "https://inside.fifa.com/fifa-rankings/world-ranking/men";
const FIFA_RANK_SCHED_API = "https://api.fifa.com/api/v3/fifarankings/rankings/rankingsbyschedule";
function fifaIsoDate(iso) { // "2026-10-07T10:10:08.375Z" -> {iso:"2026-10-07", ar:"7 أكتوبر 2026"}
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return null;
  const mo = +m[2];
  return { iso: `${m[1]}-${m[2]}-${m[3]}`, ar: `${+m[3]} ${FIFA_MONTHS_AR[mo] || mo} ${m[1]}` };
}
async function fifaRankingFetchFifa(env) { // FIFA-first; null on ANY failure (caller falls back to Wikipedia)
  try {
    const html = await (await fetch(FIFA_RANK_PAGE, WUA)).text();
    let bid = null;
    const ndm = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (ndm) { try { bid = JSON.parse(ndm[1]).buildId || null; } catch {} }
    if (!bid) { const lm = html.replace(/\\\//g, "/").match(/\/_next\/data\/([^\/]+)\/fifa-rankings\/world-ranking\/men\.json/); bid = lm ? lm[1] : null; }
    if (!bid) return null;
    const nd = await (await fetch(`https://inside.fifa.com/_next/data/${bid}/fifa-rankings/world-ranking/men.json`, WUA)).json();
    const rk = nd?.pageProps?.pageData?.ranking;
    if (!rk?.lastUpdateDate) return null;
    const updated = fifaIsoDate(rk.lastUpdateDate);
    if (!updated) return null;
    const next = rk.nextUpdateDate ? fifaIsoDate(rk.nextUpdateDate) : null;
    let sid = null;
    outer: for (const y of (rk.dates || [])) for (const d of (y.dates || [])) if (d.iso === rk.lastUpdateDate) { sid = d.id; break outer; }
    if (!sid) return null;
    const r = await fetch(`${FIFA_RANK_SCHED_API}?rankingScheduleId=${sid}&language=all`);
    if (!r.ok) return null;
    const j = await r.json();
    const rows = (j?.Results || []).map((x) => {
      const names = Array.isArray(x.TeamName) ? x.TeamName : [];
      const en = names.find((n) => n.Locale === "en-GB")?.Description || names[0]?.Description || "";
      return { team: en, rank: +x.Rank, move: +x.RankingMovement, pts: +x.TotalPoints };
    }).filter((x) => x.team && x.rank > 0).sort((a, b) => a.rank - b.rank);
    if (rows.length < 20) return null;
    return { updated, next, rows, alg: rows.find((x) => x.team === "Algeria") || null, via: "fifa" };
  } catch { return null; }
}
async function fifaRankingFetchWiki(env) { // -> {updated, next, rows:[{team,rank,move,pts}], alg} | {err} (fallback leg)
  try {
    const r = await fetch(FIFA_RANK_WIKI_API, WUA);
    if (!r.ok) return { err: "wiki http " + r.status };
    const j = await r.json();
    const content = j?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
    if (!content) return { err: "wiki no content" };
    const up = content.match(/data\.updated\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    const nx = content.match(/data\.next\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    if (!up) return { err: "wiki no updated date" };
    const rows = [...content.matchAll(/\{\s*"([^"]+)",\s*(-?\d+),\s*(-?\d+),\s*([\d.]+)/g)].map((m) => ({ team: m[1], rank: +m[2], move: +m[3], pts: +m[4] }));
    if (rows.length < 20) return { err: "wiki only " + rows.length + " rows" };
    return { updated: fifaDateStr({ day: +up[1], month: up[2], year: +up[3] }), next: nx ? fifaDateStr({ day: +nx[1], month: nx[2], year: +nx[3] }) : null, rows, alg: rows.find((x) => x.team === "Algeria") || null };
  } catch (e) { return { err: "wiki fetch " + String(e).slice(0, 80) }; }
}
async function fifaRankingFetch(env) { // -> {updated, next, rows, alg, via:"fifa"|"wiki"} | {err}; FIFA first, Wikipedia fallback
  const f = await fifaRankingFetchFifa(env);
  if (f) return f;
  const w = await fifaRankingFetchWiki(env);
  if (w.err) return w;
  return { ...w, via: "wiki" };
}
function fifaRowAr(r) { // one Top-20 row for the card: "5. المغرب  1807.37 (+2)" (USA short: "أمريكا")
  const name = r.team === "USA" ? "أمريكا" : tr(r.team);
  const mv = r.move > 0 ? ` (+${r.move})` : r.move < 0 ? ` (${r.move})` : "";
  return `${r.rank}. ${name}  ${r.pts.toFixed(2)}${mv}`;
}
function rankingCardUrl(rows, updated) { // COMBINED card (owner 2026-11-15, v3 sample bein-inspired-ranking-combined-v3.jpg): ONE portrait 1080x1350 base
  // kahwa_br/kahwa_ranking_combined3 — world Top 10 (2 cols x 5) + Arab Top 10 (2 cols x 5). (v1 base kahwa_ranking_combined is ORPHANED: it baked the
  // date "7 أكتوبر 2026", wrong for the 18 Nov release. combined3 has NO baked date — the date is the dynamic layer below.) BASE CONTRACT:
  // the base carries everything STATIC baked in — hero photo band (full Spain team, world #1) + KAHWA SPORTS badge + gold "تصنيف الفيفا" title,
  // both gold-outline panels, the gold "المنتخبات العربية" header and the footer, plus the 20 EMPTY white pills + gold rank chips (no text
  // — combined3, baked 2026-11-15; v1/v2 bases are ORPHANED). This function draws ONLY the dynamic layers: the date line + per pill (flag
  // image, rank number on the chip, "name points (move)"). Pill geometry (v3, exact): world y0=425, arab y0=905, step=78, half-height 30;
  // flag centre rel +125 (84x56), main text centred rel -82. FLAG ASSETS live on Cloudinary at kahwa_br/kahwa_flags/<iso> (the unsigned preset
  // forces the kahwa_br folder; referenced in layers as l_kahwa_br:kahwa_flags:<iso> — plain l_kahwa_flags:<iso> 400s "Resource not found").
  // HARD RULE: Algeria identical to every other Arab team — no highlight, no special colour, anywhere.
  const L = [];
  xl(L, "التصنيف الرسمي - " + updated.ar, 30, "FFFFFF", "north", 0, 283); // dynamic date (v3 date_y=300 centre; y=283 renders centred at 300 — verified by measurement on the live render)
  const pill = (r, col, yc) => {
    const iso = NAT_ISO[teamKey(r.team).k];
    if (iso) L.push(`l_kahwa_br:kahwa_flags:${iso},w_84,h_56,c_fit/fl_layer_apply,g_north,x_${col + 125},y_${yc - 28}`); // flags live at public_id kahwa_br/kahwa_flags/<iso> (unsigned preset forces the kahwa_br folder; each / becomes : in a layer) — missing ISO -> skip flag, never break the URL
    L.push(`l_text:Cairo@google_30_700:${r.rank}/fl_layer_apply,g_north,x_${col + 201},y_${yc - 16}`); // rank on the baked gold chip (no co_rgb: Cloudinary default black; sample navy 10,14,46 is ~black on white — omitting the 14 chars x 40 layers keeps the URL under 5.6K)
    const nm = r.team === "USA" ? "أمريكا" : tr(r.team);
    const mv = r.move > 0 ? ` (+${r.move})` : r.move < 0 ? ` (${r.move})` : " –"; // ASCII move: Cairo (700) has NO ▲▼ glyphs (verified: tofu boxes) — proven (+2)/(-1) style
    const main = `${nm} ${r.pts.toFixed(2)}${mv}`;
    const size = Math.max(22, Math.min(28, Math.floor(280 / (0.55 * Math.max(1, [...main].length))))); // fit the 306px slot (csz floors at 28, too big here)
    L.push(`l_text:Cairo@google_${size}_700:${cenc(guardText(main, true).text)}/fl_layer_apply,g_north,x_${col - 82},y_${yc - Math.floor(size / 2) - 1}`); // no co_rgb (default black, see rank layer)
  };
  rows.slice(0, 10).forEach((r, i) => pill(r, i < 5 ? 270 : -270, 425 + (i % 5) * 78)); // world Top 10
  rows.filter((r) => FIFA_ARAB_TEAMS.includes(r.team)).sort((a, b) => a.rank - b.rank).slice(0, 10)
    .forEach((r, i) => pill(r, i < 5 ? 270 : -270, 905 + (i % 5) * 78)); // Arab Top 10, same pill style
  return `https://res.cloudinary.com/l7scqr2u/image/upload/${L.join("/")}/q_87/kahwa_br/kahwa_ranking_combined3.jpg`;
}
function rankingCaption(d) { // dynamic caption from the parsed data (works for any release; no HH:MM time, so threeClockOk passes)
  const top20 = d.rows.slice(0, 20);
  const top1 = top20[0];
  const climber = [...top20].filter((r) => r.move > 0).sort((a, b) => b.move - a.move)[0] || null;
  const faller = [...top20].filter((r) => r.move < 0).sort((a, b) => a.move - b.move)[0] || null;
  const arab = top20.find((r) => FIFA_ARAB_TEAMS.includes(r.team)) || null;
  const seen = new Set();
  const lines = [`⚽ التصنيف العالمي للفيفا — ${d.updated.ar} (رسمي)`];
  if (top1) { lines.push(`${flagOf(top1.team)}${tr(top1.team)} في الصدارة (${top1.pts.toFixed(2)} نقطة)`); seen.add(top1.team); }
  if (climber && !seen.has(climber.team)) { lines.push(`${flagOf(climber.team)}${tr(climber.team)} يقفز إلى المركز الـ${climber.rank} (+${climber.move})`); seen.add(climber.team); }
  if (faller && !seen.has(faller.team)) { lines.push(`${flagOf(faller.team)}${tr(faller.team)} يتراجع إلى المركز الـ${faller.rank} (${faller.move})`); seen.add(faller.team); }
  if (arab && !seen.has(arab.team)) { lines.push(`${flagOf(arab.team)}${tr(arab.team)} في المركز الـ${arab.rank} (${arab.pts.toFixed(2)} نقطة)`); seen.add(arab.team); }
  if (d.alg) lines.push(`${flagOf(d.alg.team)}${tr(d.alg.team)} في المركز الـ${d.alg.rank} (${d.alg.pts.toFixed(2)} نقطة)`);
  // 2026-11-22 (E23 grouped format): the caption groups EVERY Arab team in
  // the release — name + flag + rank + points, one line each — so the post
  // is grouped in text exactly like the combined card groups it in pills.
  // The headline lines above stay (top-1 / climber / faller / first Arab);
  // this block is the complete Arab table, never a second post.
  const arabs = d.rows.filter((r) => FIFA_ARAB_TEAMS.includes(r.team)).sort((a, b) => a.rank - b.rank).slice(0, 10);
  if (arabs.length > 1) {
    lines.push(`📋 المنتخبات العربية:`);
    for (const r of arabs) lines.push(`${flagOf(r.team)}${tr(r.team)} — المركز الـ${r.rank} (${r.pts.toFixed(2)} نقطة)`);
  }
  lines.push(`📋 التصنيف الرسمي الصادر في ${d.updated.ar}`);
  if (d.next) lines.push(`📅 التصنيف القادم: ${d.next.ar}`);
  // PHOTO CREDIT (CC-BY, required): the combined card's hero band is the full Spain team photo (world #1) by Biso / Wikimedia Commons.
  // The credit is tied to the BASE photo — if #1 changes in a later release, the base needs a new photo and this line must change with it.
  lines.push("📷 منتخب إسبانيا — بيسو / ويكيميديا كومنز");
  lines.push("#كأس_العالم #الفيفا #تصنيف_الفيفا");
  return lines.join("\n");
}
async function rankingSeed(env) { // one-time deploy step: mark the current official release as already-handled, so the first cron run does not re-post it (the module still holds 7 Oct until FIFA publishes 18 Nov)
  const d = await fifaRankingFetch(env);
  if (d.err) return { ok: false, err: d.err };
  await env.STATE.put("ranking:last", JSON.stringify({ updated: d.updated.iso, kind: "seeded", postedAt: new Date().toISOString(), top1: d.rows[0] ? d.rows[0].team : "", via: "seed", src: d.via }), { expirationTtl: 365 * 86400 });
  return { ok: true, seeded: d.updated.iso };
}
async function rankingTick(env, o = {}) { // -> {ok, dup?, posted?, updated, ...}; dry=1 builds without posting; dedupe on ranking:last (official release date)
  const dry = !!o.dry;
  const d = await fifaRankingFetch(env);
  if (d.err) return { ok: false, err: d.err };
  const last = JSON.parse((await env.STATE.get("ranking:last")) || "null");
  if (last && last.updated === d.updated.iso) return { ok: true, dup: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, src: d.via };
  const top20 = d.rows.slice(0, 20);
  const card = rankingCardUrl(d.rows, d.updated); // full rows: the Arab section needs ranks 25-81 (outside the Top 20); the card slices the world Top 10 itself
  const msg = tagify(rankingCaption(d));
  if (dry) return { ok: true, dry: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, card, msg, src: d.via };
  if (isBanned(msg)) return { ok: false, err: "banned" };
  if (!threeClockOk(msg)) return { ok: false, err: "three_clock" };
  if (!(await dayCap(env))) return { ok: false, err: "day_cap" };
  const bp = await bufferPost(env, msg, card);
  let via = "";
  if (bp === true) via = "buffer:" + (LAST_VIA || "chain");
  else if (bp) return { ok: false, err: "chain_skip:" + bp, updated: d.updated.iso };
  else {
    const mkRes = await makeAccept(env, env.MAKE_WEBHOOK2, { message: msg, link: "", image: card });
    if (!mkRes.accepted) return { ok: false, err: "make_fail", updated: d.updated.iso };
    via = "make_accepted";
  }
  await env.STATE.put("ranking:last", JSON.stringify({ updated: d.updated.iso, kind: "official", postedAt: new Date().toISOString(), top1: top20[0] ? top20[0].team : "", via, src: d.via }), { expirationTtl: 365 * 86400 }); // ranking:last is the dedupe (prevents a re-post of this release); via "make_accepted" means handed to Make (2xx only), NOT a verified publish — posted:false below
  return { ok: true, posted: via !== "make_accepted", updated: d.updated.iso, next: d.next ? d.next.iso : null, via, card, src: d.via };
}
// ---------- Weekly awards (2026-11-26, Momo order + plain-words override 18:20 CET) ----------
// UCL Player of the Week + Team of the Week, league phase only (MD1-8). Two posts per
// matchweek: Thu 17:00 UTC tick (Fri/Sat 17:00 UTC catch-up for the lagging UEFA hub).
// Sources: POTW = UEFA official hub; TOTW = FotMob player ratings (reproduces FotMob's
// own TOTW 11/11). Fail CLOSED everywhere (no data -> no post + loud guard log).
// Card templates are placeholders until the other AI delivers (posts go text-only).
// First live tick: MD6, Thu 10 Dec 2026 17:00 UTC. MD5 is missed — never back-post.
// Integration verified at apply time: (a) fmDetails(env, id) is memoised per
// invocation; (b) playerLookup()/teamLookup() are the SYNC Arabic resolvers —
// resolve()/resolveCheap() are async and must never be called from the sync
// caption builders; (c) bufferPost/makeAccept/guardLog/claimOnce/dayCap/isBanned/
// tagify are used with the same call shapes as rankingTick.
const UEFA_POTW_HUB = "https://www.uefa.com/uefachampionsleague/news/02a9-21912417cdfa-6b6b1b87ad69-1000--every-uefa-champions-league-player-of-the-week/";
const FM_UCL_LEAGUE = "https://www.fotmob.com/api/data/leagues?id=42&season=2026/2027";
const AWARDS_SEASON = "2026-27";
const AWARDS_TTL = 30 * 86400; // dedupe keys live 30 days (same horizon as the D1 guard)
// 2026-11-26 POTW 520 FIX (Momo order "حل الامر جذريا"): uefa.com's
// Cloudflare edge returns HTTP 520 for ANY User-Agent starting "Mozilla/5.0"
// from cloud egress IPs — proven 26 Nov by a 9-way header matrix from Workers
// egress (Chrome 120/126, Firefox 132, bare "Mozilla/5.0" all 520; no UA or
// "KahwaBot/1.0" all 200; the Accept header is innocent). The Chrome UA was
// itself the cause of the 520 (live dry-run: potw_hub_http_520, TOTW fine).
// Do NOT "fix" this back to a browser UA. A plain fetch also works; the
// explicit self-identifying UA is used so the request is honest about what it
// is and stable if the runtime default ever changes. Fail-closed stays: any
// non-OK fetch still returns {err:"potw_hub_http_<status>"} and the tick
// skips POTW (Fri/Sat 17:00 UTC retries). If this UA ever 520s too, the
// documented fallback is Browserless /content (proven 26 Nov, ~1 unit/call)
// — it needs BROWSERLESS_API_KEY as a new Worker secret first.
const UEFA_UA = { headers: { "user-agent": "KahwaBot/1.0", "accept": "text/html,application/xhtml+xml" } };

// Minimal Arabic overrides (seed). The worker's own resolvers own the rest; add a
// name here ONLY when the resolvers miss it in the dry-run output.
const AWARDS_AR = {
  players: {
    "Anthony Gordon": "أنتوني جوردون", "Kylian Mbappé": "كيليان مبابي",
    "Alexander Isak": "ألكسندر إيزاك", "Bruno Fernandes": "برونو فيرنانديز",
    "Arda Güler": "أردا غولر", "Luis Milla": "لويس ميلا",
    "Federico Valverde": "فيديريكو فالفيردي", "Mario Hermoso": "ماريو هيرموسو",
    "Jacobo Ramón": "خاكوبو رامون", "David Raum": "دافيد راوم",
    "Alisson Becker": "أليسون بيكر", "Antonio Nusa": "أنتونيو نوسا",
    "Cucho Hernández": "كوتشو هيرنانديز",
  },
  clubs: {
    "Real Madrid": "ريال مدريد", "FC Barcelona": "برشلونة", "Barcelona": "برشلونة",
    "Liverpool": "ليفربول", "AS Roma": "روما", "Roma": "روما",
    "Como 1907": "كومو", "Como": "كومو", "RB Leipzig": "لايبزيغ",
    "Manchester United": "مانشستر يونايتد", "Man Utd": "مانشستر يونايتد",
    "Real Betis": "ريال بيتيس", "Lille": "ليل", "Villarreal": "فياريال", "Sabah": "صباح",
  },
};
// Sync resolvers ONLY: resolve()/resolveCheap() are async — calling them here would
// embed "[object Promise]" in a caption. playerLookup()/teamLookup() are sync.
// Null = name cannot be resolved to Arabic (the tick drops that post, fail-closed,
// never a Latin name or a placeholder token in a caption).
const awPlayerAr = (en) => (AWARDS_AR.players[en] || (typeof playerLookup === "function" ? playerLookup(en) : null) || null);
const awClubAr = (en) => (AWARDS_AR.clubs[en] || (typeof teamLookup === "function" ? teamLookup(en) : null) || null);

// ---------- POTW: UEFA hub ----------
// Pure: parse the hub article text into {round: {name, club, opp, hs, as,
// scoreWin, winnerAway, line}}.
// The hub renders as "### Matchday N" + "Winner (Home HS-AS Away)" with the
// WINNER'S CLUB in bold (<b>/<strong> in the raw HTML, ** in markdown). The
// score as written is home-first, so the parser records which side the winner
// was on and exposes scoreWin (winner-first, e.g. "4-1" for Sabah 1-4 Barcelona)
// — the caption NEVER prints a home-first score (it would read like a loss).
// Bold markers are kept as \x01..\x02 while other tags are stripped.
// VALIDATE against the real hub HTML in the post-deploy dry-run (the parser has
// only been checked against the crawl-rendered markdown so far).
function uefaPotwParse(html) {
  const marked = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(b|strong)>/gi, "\x01").replace(/<\/(b|strong)>/gi, "\x02")
    .replace(/<[^>]+>/g, "\n");
  const lines = marked.split("\n").map((s) => s.trim()).filter(Boolean);
  const rounds = {};
  for (let i = 0; i < lines.length; i++) {
    const m = /^Matchday\s+(\d+)\s*$/i.exec(lines[i]);
    if (!m) continue;
    const n = +m[1];
    // Winner line: "Name (TeamA HS-AS TeamB)" with the winner's club wrapped
    // in \x01..\x02. Either team may be the winner's club.
    const raw = (lines[i + 1] || "").replace(/\x01/g, "").replace(/\x02/g, "");
    const wm = /^(.+?)\s*\(\s*(.+?)\s+(\d+)\s*[-–]\s*(\d+)\s+(.+?)\)\s*$/.exec(raw);
    if (!wm) continue;
    const bold = /\x01([^\x02]+)\x02/.exec(lines[i + 1] || "");
    const boldTeam = bold ? bold[1].trim() : "";
    const tA = wm[2].trim(), tB = wm[5].trim();
    const hs = +wm[3], as = +wm[4];
    const winnerAway = boldTeam !== "" && boldTeam === tB;
    const winnerHome = boldTeam !== "" && boldTeam === tA;
    const club = winnerAway ? tB : winnerHome ? tA : "";
    const opp = winnerAway ? tA : winnerHome ? tB : "";
    if (!club || !opp) continue; // bold marker missing: cannot tell who won — skip, never guess
    rounds[n] = { name: wm[1].trim(), club, opp, hs, as, winnerAway,
      score: hs + "-" + as, scoreWin: winnerAway ? as + "-" + hs : hs + "-" + as, line: raw };
  }
  return rounds;
}
async function uefaPotwFetch(env) {
  try {
    const r = await fetch(UEFA_POTW_HUB, UEFA_UA);
    if (!r.ok) return { err: "potw_hub_http_" + r.status };
    const html = await r.text();
    if (!/Matchday/i.test(html)) return { err: "potw_hub_no_matchday" };
    return { rounds: uefaPotwParse(html) };
  } catch (e) { return { err: "potw_hub_fetch_" + String(e && e.message || e).slice(0, 60) }; }
}

// ---------- TOTW: FotMob ratings ----------
// Slot by MATCH positionId (a player's match role decides — Valverde is RB vs PSV,
// not a midfielder, even though his usual position is MF). Starters only: subs are
// excluded (Jude Bellingham 8.8 as a sub vs PSV is NOT in FotMob's own TOTW).
// Verified 26 Nov 2026: this exact rule reproduces FotMob's published TOTW Round 5,
// 11/11 names + ratings (see DESIGN.md §2.2).
function fmTotwSlot(pos, usual) {
  if (pos === 11) return "GK";
  if (pos === 32 || pos === 33 || pos === 51 || pos === 62) return "RB";
  if (pos === 34 || pos === 35 || pos === 36 || pos === 37) return "CB";
  if (pos === 38 || pos === 39 || pos === 59 || pos === 68) return "LB";
  if (usual === 2) return "MF"; // DM/CM/AM (incl. pos 85) — by usual role
  if (usual === 3) return "FW"; // RW/LW/ST/SS (incl. pos 83/87/103-115)
  if (usual === 1) return "CB"; // defensive fallback for unmapped slots
  return null;
}
const FM_TOTW_NEED = { GK: 1, RB: 1, CB: 2, LB: 1, MF: 3, FW: 3 }; // 4-3-3
function fmTotwPick(cands) { // cands: [{rating,name,team,slot,goals,assists,minutes}]
  const by = {};
  for (const c of cands) (by[c.slot] = by[c.slot] || []).push(c);
  const cmp = (a, b) => (b.rating - a.rating) || (b.goals - a.goals) || (b.assists - a.assists) || (b.minutes - a.minutes);
  const xi = [];
  for (const [slot, n] of Object.entries(FM_TOTW_NEED)) {
    const list = (by[slot] || []).sort(cmp);
    if (list.length < n) return { err: "totw_slot_short_" + slot, have: list.length, need: n };
    xi.push(...list.slice(0, n));
  }
  return { xi };
}
function fmTotwFromDetails(details) { // details: matchDetails[] for the round -> candidates
  const cands = [];
  for (const d of details || []) {
    const lu = d && d.content && d.content.lineup;
    const ps = (d && d.content && d.content.playerStats) || {};
    if (!lu) continue;
    for (const side of ["homeTeam", "awayTeam"]) {
      const t = lu[side];
      if (!t) continue;
      for (const s of t.starters || []) {
        const slot = fmTotwSlot(s.positionId, s.usualPlayingPositionId);
        if (!slot) continue;
        let rating = (s.performance || {}).rating;
        let goals = 0, assists = 0, minutes = 0;
        const p = ps[String(s.id)];
        try {
          const top = p && p.stats && p.stats[0] && p.stats[0].stats;
          if (rating == null && top && top["FotMob rating"]) rating = top["FotMob rating"].stat.value;
          if (top) { goals = (top.Goals && top.Goals.stat.value) || 0; assists = (top.Assists && top.Assists.stat.value) || 0; minutes = (top["Minutes played"] && top["Minutes played"].stat.value) || 0; }
        } catch {}
        if (rating == null) continue;
        cands.push({ rating: +rating, name: s.name, team: t.name, slot, goals, assists, minutes });
      }
    }
  }
  return cands;
}

// ---------- round detection ----------
async function awardsRound(env) { // -> {round} just-finished league-phase round, or {err}
  try {
    const r = await fetch(FM_UCL_LEAGUE, typeof FMUA !== "undefined" ? FMUA : undefined);
    if (!r.ok) return { err: "awards_leagues_http_" + r.status };
    const j = await r.json();
    const active = +(j && j.fixtures && j.fixtures.fixtureInfo && j.fixtures.fixtureInfo.activeRound && j.fixtures.fixtureInfo.activeRound.roundId || 0);
    if (!active) return { err: "awards_no_active_round" };
    const round = active - 1;
    if (round < 1 || round > 8) return { err: "awards_round_out_" + round, round };
    const ids = (j.fixtures.allMatches || []).filter((m) => String(m.round) === String(round)).map((m) => String(m.id));
    if (ids.length !== 18) return { err: "awards_round_matches_" + ids.length, round };
    return { round, ids };
  } catch (e) { return { err: "awards_leagues_fetch_" + String(e && e.message || e).slice(0, 60) }; }
}

// ---------- captions (Kahwa's own words) ----------
function potwCaption(w, round) { // null when any name is unresolvable (fail-closed)
  const p = awPlayerAr(w.name), c = awClubAr(w.club), o = awClubAr(w.opp);
  if (!p || !c || !o) return null;
  return `🏆 لاعب الأسبوع في دوري أبطال أوروبا — الجولة ${round}: ${p}!\nنجم ${c} حسمها في الفوز ${w.scoreWin} على ${o}، وتفوّق في تصويت الجماهير على أقرب منافسيه ليخطف الجائزة.`;
}
function totwCaption(xi, round) { // null when any XI name/club is unresolvable (fail-closed)
  const by = { GK: [], RB: [], CB: [], LB: [], MF: [], FW: [] };
  for (const p of xi) {
    const pn = awPlayerAr(p.name), tn = awClubAr(p.team);
    if (!pn || !tn) return null;
    by[p.slot].push(`${pn} (${tn})`);
  }
  const line = (slot) => by[slot].join("، ");
  const top = [...xi].sort((a, b) => b.rating - a.rating)[0];
  const topName = awPlayerAr(top.name);
  if (!topName) return null;
  return `⭐ تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة ${round}، حسب التقييمات:\n🧤 ${line("GK")}\n🛡️ ${line("RB")}، ${line("CB")}، ${line("LB")}\n⚙️ ${line("MF")}\n⚽ ${line("FW")}\nالأعلى تقييماً: ${topName} (${top.rating.toFixed(1)}).`;
}

// ---------- cards (other AI owns the templates; placeholders until delivered) ----------
// Base names are PLACEHOLDERS — fill with the other AI's delivered Cloudinary bases.
// Until then cardImageFor returns "" for these kinds (loud log) and posts go text-only.
function potwCardUrl(card) { // card: {name, club, round}
  if (!card || !card.name) return "";
  return "";
}
function totwCardUrl(card) { // card: {xi:[{name,team,slot,rating}], round}
  if (!card || !Array.isArray(card.xi) || card.xi.length !== 11) return "";
  return "";
}

// ---------- the tick (mirrors rankingTick) ----------
async function awardsTick(env, o = {}) {
  const dry = !!o.dry;
  const out = { ok: true, dry };
  const rnd = await awardsRound(env);
  if (rnd.err) { await guardLog(env, "awards_no_round", rnd.err, []).catch(() => null); return { ...out, ok: false, err: rnd.err }; }
  out.round = rnd.round;
  const potwKey = `awards:potw:${AWARDS_SEASON}:${rnd.round}`;
  const totwKey = `awards:totw:${AWARDS_SEASON}:${rnd.round}`;
  // POTW (UEFA hub; lags ~1 day — the Thu/Fri/Sat window covers it)
  if (!dry) { try { if (await env.STATE.get(potwKey)) out.potw = { dup: true }; } catch {} }
  if (!out.potw) {
    const hub = await uefaPotwFetch(env);
    if (hub.err) { await guardLog(env, "awards_potw_missing", hub.err, ["md" + rnd.round]).catch(() => null); out.potw = { ok: false, err: hub.err }; }
    else {
      const w = hub.rounds[rnd.round];
      if (!w || !w.name) { await guardLog(env, "awards_potw_missing", "hub has no md" + rnd.round, ["md" + rnd.round]).catch(() => null); out.potw = { ok: false, err: "potw_round_absent" }; }
      else if (!potwCaption(w, rnd.round)) { await guardLog(env, "awards_name_unresolved", w.name + " / " + w.club + " / " + w.opp, ["md" + rnd.round]).catch(() => null); out.potw = { ok: false, err: "name_unresolved" }; }
      else {
        const msg = tagify(potwCaption(w, rnd.round));
        const card = { name: w.name, club: w.club, round: rnd.round };
        let image = "";
        try { image = await cardImageFor(env, "potw", card, "awards", dry, null, msg); } catch { image = ""; }
        if (dry) { out.potw = { ok: true, dry: true, winner: w, msg, image }; }
        else {
          if (isBanned(msg)) { out.potw = { ok: false, err: "banned" }; }
          else if (!(await dayCap(env))) { out.potw = { ok: false, err: "day_cap" }; }
          else {
            const claimed = await claimOnce(env, potwKey, AWARDS_TTL, "awards").catch(() => false);
            if (!claimed) { out.potw = { dup: true }; }
            else {
              const bp = await bufferPost(env, msg, image);
              if (bp === true) out.potw = { ok: true, posted: true, via: "buffer:" + (typeof LAST_VIA !== "undefined" ? LAST_VIA : "chain"), winner: w.name, image: image || null };
              else if (bp) { if (typeof unclaim === "function") await unclaim(env, potwKey).catch(() => null); out.potw = { ok: false, err: "chain_skip:" + bp }; }
              else {
                const mk = await makeAccept(env, env.MAKE_WEBHOOK2, { message: msg, link: "", image });
                if (!mk.accepted) { if (typeof unclaim === "function") await unclaim(env, potwKey).catch(() => null); out.potw = { ok: false, err: "make_fail" }; }
                else out.potw = { ok: true, posted: false, via: "make_accepted", winner: w.name };
              }
            }
          }
        }
      }
    }
  }
  // TOTW (FotMob ratings XI)
  if (!dry) { try { if (await env.STATE.get(totwKey)) out.totw = { dup: true }; } catch {} }
  if (!out.totw) {
    let details = [];
    try { details = await Promise.all(rnd.ids.map((id) => (typeof fmDetails === "function" ? fmDetails(env, id) : null))); } catch { details = []; }
    details = (details || []).filter(Boolean);
    if (details.length !== 18) { await guardLog(env, "awards_totw_incomplete", "details " + details.length + "/18", ["md" + rnd.round]).catch(() => null); out.totw = { ok: false, err: "totw_details_" + details.length }; }
    else {
      const picked = fmTotwPick(fmTotwFromDetails(details));
      if (picked.err) { await guardLog(env, "awards_totw_incomplete", picked.err, ["md" + rnd.round]).catch(() => null); out.totw = { ok: false, err: picked.err }; }
      else if (!totwCaption(picked.xi, rnd.round)) { await guardLog(env, "awards_name_unresolved", "totw md" + rnd.round, ["md" + rnd.round]).catch(() => null); out.totw = { ok: false, err: "name_unresolved" }; }
      else {
        const msg = tagify(totwCaption(picked.xi, rnd.round));
        const card = { xi: picked.xi, round: rnd.round };
        let image = "";
        try { image = await cardImageFor(env, "totw", card, "awards", dry, null, msg); } catch { image = ""; }
        if (dry) { out.totw = { ok: true, dry: true, xi: picked.xi, msg, image }; }
        else {
          if (isBanned(msg)) { out.totw = { ok: false, err: "banned" }; }
          else if (!(await dayCap(env))) { out.totw = { ok: false, err: "day_cap" }; }
          else {
            const claimed = await claimOnce(env, totwKey, AWARDS_TTL, "awards").catch(() => false);
            if (!claimed) { out.totw = { dup: true }; }
            else {
              const bp = await bufferPost(env, msg, image);
              if (bp === true) out.totw = { ok: true, posted: true, via: "buffer:" + (typeof LAST_VIA !== "undefined" ? LAST_VIA : "chain"), image: image || null };
              else if (bp) { if (typeof unclaim === "function") await unclaim(env, totwKey).catch(() => null); out.totw = { ok: false, err: "chain_skip:" + bp }; }
              else {
                const mk = await makeAccept(env, env.MAKE_WEBHOOK2, { message: msg, link: "", image });
                if (!mk.accepted) { if (typeof unclaim === "function") await unclaim(env, totwKey).catch(() => null); out.totw = { ok: false, err: "make_fail" }; }
                else out.totw = { ok: true, posted: false, via: "make_accepted" };
              }
            }
          }
        }
      }
    }
  }
  return out;
}
// owner rule 2026-11-14 (strong viewership only): domestic-cup detection for the cup gate in toArabic. A "cup" name that is really a
// national-team tournament, a super cup or the Club World Cup is NOT a domestic cup (those keep posting).
const CUP_RE = /cup|coupe|copa|coppa|pokal|trophy/i; // 2026-11-20 RADICAL: "trophy" — EFL Trophy FTs posted via the isFT exception (other-leagues plan leak #2)
const NOT_CUP_RE = /nations|world cup|confederation cup|club world|intercontinental|super ?cup|supercup|supercopa|supercoppa|trophée|trophee|community shield|gulf cup|kirin|asian cup|arab cup|copa america|africa cup/i;
// owner rule 2026-11-14 (same order, extended to the league): 2nd-division league names. "Championship" is the EFL Championship; "Champions"
// (UEFA/CAF Champions League) does NOT contain "championship", so the big continental competitions are safe.
const DIV2_RE = /laliga 2|ligue 2|championship|segunda|serie b|2\. bundesliga|eerste divisie|liga portugal 2|primera nacional|league one|league two|serie c|3\. liga|third division|division 3|national league/i; // 2026-11-20 RADICAL: tier-3+ league names — League One/Two, Serie C, 3. Liga FTs posted via the isFT exception
// owner rule 2026-11-15 ("دورة الكونكاكاف ننقل فقط المباريات المهمة" + "ماتقولوش نتائج الفرق الضعاف"):
// CONCACAF competitions — Nations League, Gold Cup, Champions Cup, qualifiers.
const CONCACAF_RE = /concacaf/i;
// 2026-11-20 (Bayern–Köln "1" incident, radical): a team name that resolves
// to a bare number / single digit / empty string is NEVER a real team name —
// it means the parser mangled it upstream (e.g. "1. FC Köln" cut at the
// first ". "). A post carrying such a name must NEVER go out: fail CLOSED
// (drop the post, log it) instead of publishing garbage. Tight predicate:
// a resolved bare number or empty string cannot be a legitimate team.
const mangledTeam = (n) => {
  const t = (n || "").trim();
  if (!t) return true;
  if (/^\d+$/.test(t)) return true;
  const r = tr(t);
  return r === "" || /^\d+$/.test(r);
};
const badNameGuard = (what, text, actor) => { try { guardLog(null, what, text, [actor]); } catch {} };
const HT_RESUME_LINE = "⏳ الشوط الثاني ينطلق بعد قليل"; // 2026-11-21 item 55 (Momo: NO standalone 2nd-half KO post — the resume notice rides inside the HT post instead; zero extra posts, zero extra cost; no new post kind, no new publish path)
function toArabic(raw, actor = "", opts = {}) {
  CARD = null;
  if (isBanned(raw)) return null;
  // VAR: "❌⚽ VAR: Goal Disallowed 78'[ — ...]\nHome 1–1 Away\nLeague" -> rebuild as one line
  const L = raw.split("\n");
  if (/^❌⚽ VAR: Goal Disallowed/.test(L[0]) && L[1] && L[2]) raw = `VARX ${(L[0].match(/(\d+(?:\+\d+)?)'/) || [, "?"])[1]}' — ${L[1]}. ${L[2]}`;
  const text = raw.split("\n")[0];
  const sc = parseScore(text.replace(/\s\((?!agg)[^)]*\)/g, ""));
  if (!sc) return null;
  if (mangledTeam(sc.home) || mangledTeam(sc.away)) { badNameGuard("bad_name", text, actor); return null; } // safety net: never publish a mangled team name
  // STEP 2 (Momo 2026-11-20 "الجداد فقط"): a new-league cup FINAL always
  // passes, whatever the teams. isFinal arrives only from the async
  // isCupFinal check (FotMob matchRound === 'final') or from a manual
  // round-"F" entry; the sync gates below honour it. Algeria Cup is NOT
  // a final-cup here (Tier B unchanged).
  const isFinalCup = !!(opts && opts.isFinal) && isNewLeagueCup(sc.league, actor);
  const isSuperCup = /super ?cup|supercup|supercopa|supercoppa|trophée|trophee|community shield/i.test(sc.league || ""); // 2026-11-20 RADICAL: one-match finals always post (Algerian Super Cup, Argentina Supercopa) — NOT_CUP_RE already treats them as non-cups
  // small-match rule (2026-11-14; RADICAL 2026-11-20: the FT exemption is dead — see the gate below)
  const isFT = /^🏁 FULLTIME/.test(text);
  const isArab = CX_ARAB_NT.test(sc.home) || CX_ARAB_NT.test(sc.away);
  const concacafImp = CONCACAF_RE.test(sc.league || "") && concacafImportantNow(); // owner 2026-11-16: the remaining CONCACAF matches are ALL important (detailed coverage) until 2027-04-01 — this lifts the small-match, CUP and CONCACAF blocks together; a no-big-team CONCACAF match is blocked by the small-match gate first, so lifting only the CONCACAF gate would change nothing
  if (!bigTeam(sc.home) && !bigTeam(sc.away) && !isArab && !concacafImp && !isFinalCup && !isSuperCup) return null; // 2026-11-20 RADICAL (Troyes 3-1 Le Havre FT posted 0-big, then deleted): the FT exemption is DEAD — an FT obeys the same importance rule as a goal. Preserved: Arab-NT FTs, CONCACAF lift (until 2027-04-01), new-league cup finals, one-match Super Cups. Domestic gates below (ALG/SAU/BRA/ARG/EGY) already cover FTs.
  // owner rule 2026-11-20 (Momo: Algerian league — important matches only, "who will watch Biskra vs Sétif?"):
  // an Algerian domestic match posts ONLY if it is important (Tier B: both teams in the Big 7 for Ligue 1,
  // big-vs-big for the Cup, Super Cup always). This gate sits above the FT exception, so a Biskra–Sétif FT is blocked too.
  // UNCHANGED by STEP 2: the Algeria Cup final does NOT always pass (CX champion card covers it).
  if (isAlgDomestic(sc.league, actor) && !algImportantMatch(sc.home, sc.away, sc.league, actor)) return null;
  // owner rule 2026-11-20 (Momo: Saudi Pro League — only high-viewership matches):
  // BOTH teams must be big; one-big posts nothing (goals AND FTs — above the FT exception).
  if (isSauDomestic(sc.league, actor) && !sauImportantMatch(sc.home, sc.away, sc.league, actor, opts)) return null;
  // owner rule 2026-11-20 (Momo: Brazil Série A — only high-viewership matches):
  // allowlist first (the brasil actor carries youth/regional noise — only Série A
  // and the senior Copa do Brasil post), then both-big (goals AND FTs — above the FT exception).
  if (actor.startsWith("brasil") && !isBraDomestic(sc.league, actor)) return null;
  if (isBraDomestic(sc.league, actor) && !braImportantMatch(sc.home, sc.away, sc.league, actor, opts)) return null;
  // owner rule 2026-11-20 (Momo: Argentina Primera División — only high-viewership matches):
  // BOTH teams must be big; one-big posts nothing (goals AND FTs — above the FT exception).
  // No feed actor exists (ESPN + FotMob only); super cups are one-match finals, always.
  if (isArgDomestic(sc.league, actor) && !argImportantMatch(sc.home, sc.away, sc.league, actor, opts)) return null;
  // owner rule 2026-11-20 (Momo: Egypt — only high-viewership matches, BOTH-BIG
  // only, decided 2026-11-21 00:01 CET): an Egyptian domestic match posts ONLY
  // if BOTH teams are big (Al Ahly / Zamalek / Pyramids) — league AND cup
  // (goals AND FTs — above the FT exception). The Egypt Cup final always
  // passes (STEP 2, isFinal). Live source = FotMob (verified 2026-11-20:
  // Egyptian Premier League + Cup in the day bundle; no actor, ESPN dead).
  if (isEgyDomestic(sc.league, actor) && !egyImportantMatch(sc.home, sc.away, sc.league, actor, opts)) return null;
  // owner rule 2026-11-20 (Momo: other leagues — friendlies, important matches only):
  // a friendly posts ONLY if BOTH teams are big (goals AND FTs — this gate does not
  // exempt FTs). The Arab-NT exception is kept: an Algeria/Morocco/Egypt friendly
  // still posts whatever the opponent. Feed-only: no KO path carries friendlies
  // (ESPN_LG / fmLgKey have no friendly mapping), so koGatePass needs no change.
  // Women's friendlies are untouched (the /women/ exclusion keeps them exactly as today).
  if (/^(friendlies|international friendl(?:y|ies))/i.test(sc.league || "") && !/women/i.test(sc.league || "") && !isArab && !(bigTeam(sc.home) && bigTeam(sc.away))) return null;
  // owner rule 2026-11-14 ("حبس ماتشات الدرجة الثانية فالكاس" + "لازم المباريات اللي تتنشر تكون عندها نسبة مشاهدة قوية"): a small match in a
  // DOMESTIC cup is not published at all, not even FT (cup minnow ties like Vendée Fontenay–Clermont flooded the page 2026-11-14). Big/Arab
  // cup ties still post; league FTs are unchanged ("don't miss 2nd-division matches" = the league).
  // STEP 2: a new-league cup final is exempt (it always passes).
  if (!bigTeam(sc.home) && !bigTeam(sc.away) && !isArab && !concacafImp && !isFinalCup && CUP_RE.test(sc.league || "") && !NOT_CUP_RE.test(sc.league || "")) return null;
  // owner rule 2026-11-14, extended 18:15 CET ("مام فالدوري الدرجة الثانية ايضا مايتنشرش"): a 2nd-division LEAGUE match is not published
  // either, whatever the teams — categorical (a relegated big club's 2nd-division match is still a 2nd-division match). The feed carries no
  // 2nd-division league matches today (verified for ligue1: 0 Ligue 2 in the last 100 posts), so this gate guards any future source.
  if (DIV2_RE.test(sc.league || "")) return null;
  // owner rule 2026-11-15 ("دورة الكونكاكاف ننقل فقط المباريات المهمة" + "ماتقولوش نتائج الفرق الضعاف"):
  // CONCACAF: only IMPORTANT matches post — a match with NO big team posts NOTHING, not even FT.
  if (CONCACAF_RE.test(sc.league || "") && !bigTeam(sc.home) && !bigTeam(sc.away) && !concacafImp) return null; // owner 2026-11-16: the remaining CONCACAF matches are ALL important (detailed coverage) until 2027-04-01; after that the old gate returns
  let lg = actor.startsWith("saudi") && sc.league === "Pro League" ? "الدوري السعودي" : actor.startsWith("algeria") && sc.league === "Ligue 1" ? "الرابطة المحترفة الأولى الجزائرية" : actor.startsWith("brasil") && sc.league === "Serie A" ? "الدوري البرازيلي" : /Liga Profesional/i.test(sc.league) ? "الدوري الأرجنتيني" : leagueAr(sc.league); // FotMob names carry round suffixes ("Liga Profesional - Clausura - 8th Finals") so the map's exact key never matches — substring override, Brazil pattern
  const ht = (x) => `#[[${x}]]`;
  LG_UNMAPPED = ""; if (!lg || /[A-Za-z]/.test(lg)) { LG_UNMAPPED = sc.league || "?"; lg = ""; } // unknown competition -> omitted (a Latin name is blocked by the guard = lost post)
  const tag = `${lg ? `\n\n🏆 ${lg}` : ""}\n\n${[ht(tr(sc.home)), ht(tr(sc.away)), ...(lg ? [ht(lg)] : []), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ")}`;
  CARD = { home: tr(sc.home), away: tr(sc.away), hs: sc.hs, as: sc.as, sub: lg, lg, dt: koDtLine(), homeEn: sc.home, awayEn: sc.away, lgEn: sc.league, caf: CAF_NAME_KEY[String(sc.league || "").trim()] || false };
  let m;
  if ((m = text.match(/^VARX\s([\d+?]+)'/))) {
    if (m[1] !== "?") CARD.min = m[1]; // 2026-11-26 (VAR card slot): the correction minute, for the var card's minute-only layout — the retraction path carries no CARD.goal, so without this the minute could never reach the card
    return `❌ إلغاء الهدف بعد العودة لتقنية الفيديو في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  // Goals: "GOAL! 83' — T. Makubo scores for X." | "Name 39' — Goal for X." | "Name 39' — Own goal, for X." | "GOAL! 85' — X."
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) {
    if (isBadScorer(m[2])) return null; // 2026-11-20 "تبد": placeholder scorer — bare alert in substance, the named post follows
    if (mangledTeam(m[3])) { badNameGuard("bad_name_goal", text, actor); return null; } // safety net: scorer's team mangled — never publish
    const pen = /\(pen(?:alty)?\)/i.test(text) ? " (ركلة جزاء)" : ""; // 2026-11-26 (sports audit): was /pen/i on the whole text — "Independiente" contains "pen", so Merentiel 53' open play was labelled a penalty. The real pen signal is the explicit " (pen)"/"(penalty)" marker the builders append.
    CARD.sub = `${pl(m[2], m[3])} (${tr(m[3])}) في الدقيقة ${m[1]}${pen}`;
    CARD.goal = { min: m[1], player: pl(m[2], m[3]), team: tr(m[3]), teamEn: m[3], side: teamKey(m[3]).k === teamKey(sc.home).k ? "left" : "right", own: false }; // 2026-11-24 emerald: structured goal fields for the emerald goal card (emblem = scoring side)
    return `⚽ هدف! ${pl(m[2], m[3])} يسجل لـ${tr(m[3])} في الدقيقة ${m[1]}${pen}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sGoal for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) {
    if (isBadScorer(m[1])) return null; // 2026-11-20 "تبد": placeholder scorer — bare alert in substance, the named post follows
    if (mangledTeam(m[3])) { badNameGuard("bad_name_goal", text, actor); return null; } // safety net: scorer's team mangled — never publish
    const pen = /\(pen(?:alty)?\)/i.test(text) ? " (ركلة جزاء)" : ""; // 2026-11-26 (sports audit): was /pen/i on the whole text — "Independiente" contains "pen", so Merentiel 53' open play was labelled a penalty. The real pen signal is the explicit " (pen)"/"(penalty)" marker the builders append.
    CARD.sub = `${pl(m[1], m[3])} (${tr(m[3])}) في الدقيقة ${m[2]}${pen}`;
    CARD.goal = { min: m[2], player: pl(m[1], m[3]), team: tr(m[3]), teamEn: m[3], side: teamKey(m[3]).k === teamKey(sc.home).k ? "left" : "right", own: false }; // 2026-11-24 emerald
    return `⚽ هدف! ${pl(m[1], m[3])} يسجل لـ${tr(m[3])} في الدقيقة ${m[2]}${pen}\n\n${scoreLine(sc)}${tag}`;
  }
  // 2026-11-23 (Momo order: Amputee WC no-scorer exception) — scorer-less goal
  // raws built by manualFtTick ("GOAL! 14' — Turkey scores." / "GOAL! 14' —
  // Own goal, for Turkey."). Amputee World Cup ONLY: any other comp falls
  // through to the bare-GOAL! branch below, which still returns null.
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\sOwn goal, for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) {
    if (sc.league !== "Amputee World Cup") return null;
    if (mangledTeam(m[2])) { badNameGuard("bad_name_goal", text, actor); return null; }
    CARD.sub = `هدف عكسي لصالح ${tr(m[2])} في الدقيقة ${m[1]}`;
    CARD.goal = { min: m[1], player: "هدف عكسي", team: tr(m[2]), teamEn: m[2], side: teamKey(m[2]).k === teamKey(sc.home).k ? "left" : "right", own: true }; // 2026-11-24 emerald
    return `⚽ هدف عكسي! هدف عكسي لصالح ${tr(m[2])} في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores\.\s/))) {
    if (sc.league !== "Amputee World Cup") return null;
    if (mangledTeam(m[2])) { badNameGuard("bad_name_goal", text, actor); return null; }
    const pen = /\(pen(?:alty)?\)/i.test(text) ? " (ركلة جزاء)" : ""; // 2026-11-26 (sports audit): was /pen/i on the whole text — "Independiente" contains "pen", so Merentiel 53' open play was labelled a penalty. The real pen signal is the explicit " (pen)"/"(penalty)" marker the builders append.
    CARD.sub = `${tr(m[2])} في الدقيقة ${m[1]}${pen}`;
    CARD.goal = { min: m[1], player: "", team: tr(m[2]), teamEn: m[2], side: teamKey(m[2]).k === teamKey(sc.home).k ? "left" : "right", own: false }; // 2026-11-24 emerald (scorer-less: player layer skipped)
    return `⚽ هدف! ${tr(m[2])} يسجل في الدقيقة ${m[1]}${pen}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sOwn goal, for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) {
    if (isBadScorer(m[1])) return null; // 2026-11-20 "تبد": placeholder scorer — bare alert in substance, the named post follows
    if (mangledTeam(m[3])) { badNameGuard("bad_name_goal", text, actor); return null; } // safety net: scorer's team mangled — never publish
    CARD.sub = `هدف عكسي — ${pl(m[1])} لصالح ${tr(m[3])} في الدقيقة ${m[2]}`;
    CARD.goal = { min: m[2], player: pl(m[1]), team: tr(m[3]), teamEn: m[3], side: teamKey(m[3]).k === teamKey(sc.home).k ? "left" : "right", own: true }; // 2026-11-24 emerald
    return `⚽ هدف عكسي! ${pl(m[1])} يسجل خطأ في مرماه لصالح ${tr(m[3])} في الدقيقة ${m[2]}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\.\s/))) {
    return null; // 2026-11-17 (radical: bare "GOAL!" alert with no scorer name — the named goal post follows; posting the bare alert duplicates the goal (Malaysia-Yemen 2x) and carries no scorer, so skip it)
  }
  if (/^🏁 FULLTIME/.test(text)) {
    // 2026-11-21 (Amputee WC SF2 Ghana 1-1 Turkey, Ghana won 4-3 on pens):
    // a shootout result arrives via opts.pens (p1 = home shootout, p2 = away
    // shootout, same convention as cxFinalPost). Decided shootout -> winner
    // headline + shootout in parens (ESPN pattern); undecided/no pens ->
    // exactly today's rendering (ftLine + scoreLine). CARD stays hs/as.
    const pens = opts && opts.pens;
    if (pens && pens.p1 != null && pens.p2 != null && +pens.p1 !== +pens.p2) {
      const p1 = +pens.p1, p2 = +pens.p2, wHome = p1 > p2;
      const w = wHome ? sc.home : sc.away, l = wHome ? sc.away : sc.home;
      const head = `🏁 نهاية المباراة بفوز ${flagOf(w)}${tr(w)} على ${flagOf(l)}${tr(l)} بركلات الترجيح ${Math.max(p1, p2)}–${Math.min(p1, p2)} بعد التعادل ${sc.hs}–${sc.as}`;
      const lines = `🔸 ${flagOf(sc.home)}${tr(sc.home)}: ${sc.hs} (${p1})\n🔸 ${flagOf(sc.away)}${tr(sc.away)}: ${sc.as} (${p2})\n(ركلات الترجيح بين القوسين)`;
      return `${head}\n\n${lines}${tag}`;
    }
    return `${ftLine(sc)}\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^⏸️ HALFTIME/.test(text)) return `⏸️ نهاية الشوط الأول\n\n${scoreLine(sc)}\n${HT_RESUME_LINE}${tag}`; // owner 2026-11-14: halftime card (was dead code after GOALS_ONLY) // 2026-11-21 item 55: resume line inside the HT post — NO standalone 2nd-half KO post
  if (env_kickoff && /^⚽ KICKOFF/.test(text)) return `🔔 انطلاق المباراة: ${flagOf(sc.home)}${tr(sc.home)} ضد ${flagOf(sc.away)}${tr(sc.away)}${tag}`;
  if ((m = text.match(/^PENALTY MISSED!\s([\d+]+)'\s—\s(.+?)'s penalty is (?:missed|saved) for\s(.+?)(?<!\bSt)(?<!\b[A-Z][a-z]?)(?<!\b[A-Z](?:\.[A-Z])+)(?<!\b\d)\.\s/))) {
    if (isBadScorer(m[2])) return null; // 2026-11-20 "تبد": placeholder player — skip, the named post follows
    if (mangledTeam(m[3])) { badNameGuard("bad_name_goal", text, actor); return null; } // safety net: team mangled — never publish
    CARD.sub = `${pl(m[2], m[3])} (${tr(m[3])}) في الدقيقة ${m[1]}`;
    return `❌ ضربة جزاء ضائعة! ${pl(m[2], m[3])} يضيّع ركلة جزاء لـ${tr(m[3])} في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^PENALTY MISSED!/.test(text)) { if ((m = text.match(/^PENALTY MISSED!\s([\d+]+)'/))) CARD.sub = `ضربة جزاء ضائعة في الدقيقة ${m[1]}`; return `❌ ضربة جزاء ضائعة!\n\n${scoreLine(sc)}${tag}`; } // 2026-11-21 (O-76: "ضربة جزاء ضائعة لمن؟"): the unnamed fallback set NO sub, so the card showed only the score. The named form above already sets player+team+minute; here the minute is all the text carries — it now renders instead of a bare card. The team is unknowable from this wording (the named rendering follows from the other path, same as the v81 nameless-red skip).
  if ((m = text.match(/^🟥\s(?:Red Card|Second Yellow \(off\))\s((?:[\d+]+)(?:'\+\d+)?)'\s(?:—\s(.+?)\s)?\((.+?)\)/))) { // owner 2026-11-15: red card posts (was dead code after GOALS_ONLY). 2026-11-24 (Waad 45+2'): also accept ESPN-style 45'+2' — the old ([\d+]+)' missed it and the card fell through to GOALS_ONLY null with no trace
    const rmin = m[1].replace("'", ""); // "45'+2" -> "45+2"; "51" unchanged
    if (!m[2]) return null; // 2026-11-17 v81 (Saudi red card posted twice: 50' nameless + 51' Lajami): a card with no player name is noise — the named rendering follows from the other path; skip it rather than posting "(Team)" with no name
    if (isBadScorer(m[2])) return null; // 2026-11-20 "تبد": placeholder player — skip, the named post follows
    if (mangledTeam(m[3])) { badNameGuard("bad_name_goal", text, actor); return null; } // safety net: team mangled — never publish
    CARD.sub = `${pl(m[2], m[3])} (${tr(m[3])}) في الدقيقة ${rmin}`; // 2026-11-17 v82 (Momo: the red-card IMAGE never said which team the card was for): same player+team+minute convention as goals/penalties — without it sub stays = lg and cardUrl renders no sub line at all, so the image shows the score but never the carded team
    CARD.red = { min: rmin + "'", player: pl(m[2], m[3]), team: tr(m[3]), teamEn: m[3], reason: /Second Yellow/i.test(text) ? "إنذار ثانٍ" : "طرد مباشر" }; // 2026-11-24 emerald: red minute stored WITH the apostrophe (kit does not strip it, unlike the goal minute)
    return `🟥 بطاقة حمراء${m[2] ? " لـ" + pl(m[2], m[3]) : ""} (${tr(m[3])}) في الدقيقة ${rmin}\n\n${scoreLine(sc)}${tag}`;
  }
  if (GOALS_ONLY) return null;
  if (/missed penalty|penalty missed|penalty saved/i.test(text)) {
    return `❌ ضربة جزاء ضائعة!\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^⏸️ HALFTIME/.test(text)) return `⏸️ نهاية الشوط الأول\n\n${scoreLine(sc)}\n${HT_RESUME_LINE}${tag}`; // 2026-11-21 item 55: same resume line (dead branch after GOALS_ONLY, kept in sync)
  if (/^🏁 FULLTIME/.test(text)) return `${ftLine(sc)}\n\n${scoreLine(sc)}${tag}`;
  if (env_kickoff && /^⚽ KICKOFF/.test(text)) return `🔔 انطلاق المباراة: ${flagOf(sc.home)}${tr(sc.home)} ضد ${flagOf(sc.away)}${tr(sc.away)}${tag}`;
  return null; // skip substitutions, yellow cards, lineups, ratings, 2nd half
}

// Volume rules (user OK 2026-10-26 "احسنت"): live goals/VAR/missed pens only for TOP matches; others = FT card only; kickoff only for TOP (user 14:08); daily cap DAILY_CAP (default 30); TOP kickoff/lineup/FT exempt.
// audit 2026-10-28: TOP is decided by team identity (isTopMatch/topLine, audit2 patch). This regex is only the fallback for an unparseable line:
// no bare "Atlético" (every Atlético X matched), no country words (league names like "Coupe de France" matched), reserve/other-country namesakes excluded.
const TOP_RE = /Real Madrid(?! Castilla| B\b)|\bBarcelona\b(?! SC| B\b| Atl)|Atl[eé]tico(?: de)? Madrid|Manchester City|Man City|Manchester United|Man United|\bLiverpool\b(?! Montevideo)|\bArsenal\b(?! Tula| de Sarand)|\bChelsea\b|\bBayern\b(?! II| Hof)|\bDortmund\b(?! II)|Paris S(?:aint|t\.?\b|G\b|-G\b)|\bPSG\b|\bInter\b(?! Miami| Turku| Club| Bratislava| Kashi| de )|Internazionale|AC Milan|Juventus(?! Next)|\bNapoli\b|MC Alger|USM Alger|CR Belouizdad|JS Kabylie|ES S[eé]tif/;
async function dayCap(env, exempt = false) {
  const k = "pday:" + new Date().toISOString().slice(0, 10), n = parseInt((await env.STATE.get(k)) || "0");
  if (!capAllowed(env, CAP_TIER, n, exempt)) { await guardLog(env, "day_cap", "tier " + (CAP_TIER || (exempt ? "exempt" : "C")) + " n=" + n, []); return false; }
  await env.STATE.put(k, String(n + 1), { expirationTtl: 172800 }); CAP_K = k; return true;
}
let STORY_AFTER = [];
// ===== Shadow failover (tffh copy only, 2026-11-10; live-post wiring phase 2, 2026-11-10) =====
// The Monobb558 worker stays the LIVE publisher; this tffh copy only WATCHES
// it. On every tick the copy fetches the live worker's public ?zstat=1 and
// reads lastOk (its last successful post). A postable big-team event seen by
// this copy is recorded in fo:pending; if the event is older than
// FO_GRACE_MS and the live worker's lastOk is still older than the event,
// the live worker is presumed dead. SHADOW MODE (FAILOVER_SHADOW="true",
// the default): only LOG "WOULD POST" (console + fo:shadow:last KV +
// guardLog) and post NOTHING. ARMED MODE (FAILOVER_SHADOW="false"):
// foPost() sends the event through the normal publish chain (bufferPost:
// buffer > zernio > woop > hermoso > shapeless), with the same claimOnce
// dedupe — a per-event fo:claim key first, then bufferPost's own pub:
// claim — and only while the master switch ENABLED is "true" (the same
// gate as the normal live-goal path; ENABLED2 governs the secondary jobs,
// which failover never touches). No extra day-cap slot: run__0 already
// counted the event when it was first seen. No story, no Make fallback.
// A failed post is retried on later ticks until the 15-min MAX_AGE window
// prunes the event; a dup/guard block drops it.
// Fail CLOSED: a failed ?zstat=1 fetch or a null lastOk means
// "inconclusive" — log it and post nothing. A network blip never flips.
// livePostWired in the foEvaluate result (and ?zstat=1) is true ONLY when
// the wiring exists AND the flag is armed AND ENABLED is "true".
// Live-goal loop only (daily/5-min jobs are NOT included here).
async function foCheck(env) { // liveness probe of the live (Monobb558) worker; never throws
  const url = (env.LIVE_URL || "https://kahwa-goalbot.monobb558.workers.dev") + "/?zstat=1";
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return { ok: false, err: "http " + r.status, checkedAt: new Date().toISOString() };
    const j = await r.json().catch(() => null);
    const t = j && j.lastOk && j.lastOk.t ? Date.parse(j.lastOk.t) : NaN;
    if (!j || isNaN(t)) return { ok: false, err: "no lastOk", checkedAt: new Date().toISOString() };
    return { ok: true, lastOk: j.lastOk.t, lastOkMs: t, checkedAt: new Date().toISOString() };
  } catch (e) { return { ok: false, err: String(e && e.message || e).slice(0, 120), checkedAt: new Date().toISOString() }; }
}
async function foRecord(env, ev) { // record a postable event seen by this copy (real ticks only); never throws
  try {
    const list = JSON.parse((await env.STATE.get("fo:pending")) || "[]");
    if (list.some((x) => x.uri === ev.uri)) return;
    list.push(ev);
    const put = env.STATE.putBatched ? env.STATE.putBatched.bind(env.STATE) : env.STATE.put.bind(env.STATE); // batched on the scheduled path (flushed once per tick by kvFlush); plain put on a raw env
    await put("fo:pending", JSON.stringify(list.slice(-FO_MAX_PENDING))); // DO RADICAL (2026-11-19): batched (was an immediate kc_put + the get above)
  } catch {}
}
const FO_LIVE_POST_WIRED = true; // phase-2 (2026-11-10): the armed live-post path (foPost -> bufferPost) exists in this build; the reported indicator is still false until armed (see foEvaluate)
// ===== Make / ActivePieces webhook acceptance — NOT a verified publish (2026-11-19, Make verification fix) =====
// A webhook answers HTTP 2xx the moment it ACCEPTS the payload; the scenario then
// posts to Facebook asynchronously. A 2xx therefore proves NOTHING about Facebook
// delivery — the 19 Nov JSK–USMA FT was logged "failover_posted via make" on a 2xx
// while the post never landed on the page. makeAccept returns { accepted, postId }:
// accepted means only "the webhook took the payload". postId is extracted best-effort
// from the response body (a Webhook Response module returning a Facebook post id or
// post URL) for the guard log; it is NEVER treated as verified delivery — this worker
// holds no Facebook Graph token to verify it. Callers must log "make_accepted" (never
// "posted"), must NOT set lastOk, and must NOT increment a success counter.
async function makeAccept(env, url, payload) {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(30000) });
    if (!r.ok) return { accepted: false, postId: null };
    let body = "";
    try { body = await r.text(); } catch {}
    return { accepted: true, postId: extractFbPostId(body) };
  } catch { return { accepted: false, postId: null }; }
}
function extractFbPostId(body) {
  if (!body) return null;
  const s = String(body).slice(0, 2000);
  const m = s.match(/facebook\.com\/[^"'\s]*\/posts\/(\d{6,})/) || s.match(/["'](?:post_id|postId|facebook_post_id|fb_post_id)["']\s*:\s*["']?(\d{6,})["']?/);
  if (m) return m[1];
  if (s.length < 500) { try { const j = JSON.parse(s); if (j && typeof j === "object") for (const k of ["id", "post_id", "postId"]) if (typeof j[k] === "string" && /^\d{6,}$/.test(j[k])) return j[k]; } catch {} }
  return null;
}
async function foPost(env, ev) { // ARMED MODE ONLY: post one dead-worker event via the normal publish chain; returns "posted" | "dup" | "blocked" | "failed" | "gated" | "make_accepted" | "ap_accepted"; never throws
  if (env.ENABLED !== "true") return "gated"; // master publishing switch (same gate as the normal live-goal path in run__0)
  const text = ev.full || ev.message || "";
  if (!text) return "blocked";
  const prevCrit = CLAIM_CRIT; CLAIM_CRIT = true; // this event already passed every guard in run__0 and would otherwise be lost: TOP-event posture (memory-only claim if DO+KV are both down)
  try {
    const ck = "fo:claim:" + (await sha16(ev.uri || text)); // failover-path dedupe: one event must never post twice, even if foEvaluate runs twice (tick + retry)
    if (!(await claimOnce(env, ck, 43200, "fo"))) { await guardLog(env, "failover_dup_claim", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: already claimed by an earlier failover pass", [ev.actor]); return "dup"; }
    let r = false;
    try { r = await bufferPost(env, text, ev.image || ""); } catch { r = false; } // publish chain: buffer > zernio > woop > hermoso > shapeless; NO Make fallback (the chain's own pub: dedupe must stay the single guard against double-posting with a recovering live worker)
    if (r === true) { await guardLog(env, "failover_posted", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via " + (LAST_VIA || "?") + " " + String(ev.message || "").slice(0, 80), [ev.actor, LAST_VIA || ""]); return "posted"; }
    if (r === "dup_block") { await guardLog(env, "failover_dup_block", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: content already out (pub: claim)", [ev.actor]); return "dup"; } // same content already published — drop, never retry
    if (r === "guard_block") { await guardLog(env, "failover_guard_block", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: pre-publish guard refused it", [ev.actor]); return "blocked"; } // will never pass the guard — drop
    // v91: chain failed — try the AP overflow, then Make, before giving up. foPost previously had NO fallback at all, so on a Zernio-capped day every failover retry died in the chain and the event aged out of fo:pending unposted (Denmark-Norway + Wales-Portugal FTs, 2026-11-17).
    {
      const mon = "count:" + new Date().toISOString().slice(0, 7);
      const n = parseInt((await env.STATE.get(mon)) || "0");
      const apk = "apcount:" + new Date().toISOString().slice(0, 7);
      const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && (n >= parseInt(env.MONTHLY_CAP || "480") || await zernioCapped(env)) && parseInt((await env.STATE.get(apk)) || "0") < 900));
      if (useAP) {
        await env.STATE.delete("aptest");
        await env.STATE.put(apk, String(parseInt((await env.STATE.get(apk)) || "0") + 1), { expirationTtl: 3456000 });
        await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: text.slice(0, 120) }), { expirationTtl: 604800 });
        let apRes = { accepted: false, postId: null }; try { apRes = await makeAccept(env, env.AP_WEBHOOK, { target_page: "Kahwa sports", text: text, image_url: ev.image || "" }); } catch { apRes = { accepted: false, postId: null }; }
        if (apRes.accepted) { await guardLog(env, "failover_ap_accepted", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via activepieces (unverified — webhook 2xx only" + (apRes.postId ? ", post id " + apRes.postId : "") + ") " + String(ev.message || "").slice(0, 80), [ev.actor, "activepieces"]); return "ap_accepted"; } // NOT "posted": webhook acceptance is not a verified Facebook publish
        await guardLog(env, "ap_failed", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: AP webhook failed, trying Make", [ev.actor]);
      }
      if (env.MAKE_WEBHOOK && n < parseInt(env.MONTHLY_CAP || "480")) {
        await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
        let mkRes = { accepted: false, postId: null }; try { mkRes = await makeAccept(env, env.MAKE_WEBHOOK, { message: text, image: ev.image || "", source: ev.uri || "" }); } catch { mkRes = { accepted: false, postId: null }; }
        if (mkRes.accepted) { await guardLog(env, "failover_make_accepted", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via make (unverified — webhook 2xx only" + (mkRes.postId ? ", post id " + mkRes.postId : "") + ") " + String(ev.message || "").slice(0, 80), [ev.actor, "make"]); return "make_accepted"; } // NOT "posted": Make acceptance is not a verified Facebook publish (2026-11-19 FT was "posted via make" but never landed). lastOk is NOT set, no success counter moves; the fo claim stays held so it cannot re-post.
        await env.STATE.put(mon, String(n), { expirationTtl: 3456000 }); // refund the monthly count on failure
      }
    }
    await unclaim(env, ck); // nothing went out: release the fo claim so the next tick can retry inside MAX_AGE (bufferPost already released its pub: claim)
    await guardLog(env, "failover_post_failed", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: chain failed (" + String(r) + "), retry next tick", [ev.actor]);
    return "failed";
  } catch { return "failed"; } finally { CLAIM_CRIT = prevCrit; }
}
let FO_SHADOW_SIG = ""; // DO RADICAL (2026-11-19): signature of the last persisted foEvaluate decision — the fo:shadow:last write is skipped when the decision has not changed (it is re-written identically every tick otherwise)
async function foEvaluate(env, dry = false) { // evaluate pending events vs the live worker; returns the decision; never throws
  const now = Date.now();
  const shadow = env.FAILOVER_SHADOW !== "false"; // default ON (shadow = log only)
  const armed = !shadow, gatesOpen = env.ENABLED === "true";
  let list = [];
  try { list = JSON.parse((await env.STATE.get("fo:pending")) || "[]"); } catch {}
  const fresh = list.filter((x) => x && x.eventTime && now - Date.parse(x.eventTime) < MAX_AGE_MS); // prune past the 15-min window
  const check = await foCheck(env);
  const out = { shadow, livePostWired: FO_LIVE_POST_WIRED && armed && gatesOpen, checkedAt: check.checkedAt, liveOk: check.ok, liveLastOk: check.lastOk || null, liveErr: check.err || null, pending: fresh.length, wouldPost: [], alive: [], inconclusive: [], posted: [], postFailed: [], makeAccepted: [], apAccepted: [] };
  if (armed && !gatesOpen) console.log("[failover] ARMED (FAILOVER_SHADOW=false) but ENABLED!=true — posting gated off, logging only");
  if (!check.ok) { // fail closed: cannot tell whether the live worker is dead
    out.inconclusive = fresh.map((x) => x.uri);
    console.log("[failover] INCONCLUSIVE live check failed (" + (check.err || "?") + "); pending=" + fresh.length + "; posting nothing");
  } else {
    for (const ev of fresh) {
      const et = Date.parse(ev.eventTime);
      if (check.lastOkMs >= et) { out.alive.push(ev.uri); continue; } // live worker posted at/after this event: alive (proxy — lastOk is its last post of any event)
      if (now - et < FO_GRACE_MS) continue; // inside the 5-min grace: wait
      out.wouldPost.push(ev.uri); // grace expired and the live worker still hasn't posted at/after this event
      if (shadow || dry) { console.log("[failover] WOULD POST " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: " + String(ev.message || "").slice(0, 80) + " (live lastOk " + check.lastOk + ")"); continue; } // shadow mode, or a read-only dry run: log only, never post
      const pr = await foPost(env, ev); // ARMED: send it through the normal publish chain
      if (pr === "posted") { out.posted.push(ev.uri); console.log("[failover] POSTED " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via " + LAST_VIA + " (live lastOk " + check.lastOk + ")"); }
      else if (pr === "make_accepted") { out.makeAccepted.push(ev.uri); console.log("[failover] MAKE-ACCEPTED (unverified) " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: handed to Make, Facebook delivery NOT verified (live lastOk " + check.lastOk + ")"); }
      else if (pr === "ap_accepted") { out.apAccepted.push(ev.uri); console.log("[failover] AP-ACCEPTED (unverified) " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: handed to ActivePieces, Facebook delivery NOT verified (live lastOk " + check.lastOk + ")"); }
      else if (pr === "failed" || pr === "gated") out.postFailed.push(ev.uri); // nothing went out: keep in pending, retry next tick (inside MAX_AGE)
      // "dup" / "blocked" / "make_accepted" / "ap_accepted": already out, never postable, or handed off unverified — dropped below (foPost already guard-logged). Handed-off events are dropped from pending (no retry, to avoid a duplicate if the webhook did deliver) but are NOT counted in out.posted.
    }
  }
  const keep = fresh.filter((x) => !out.alive.includes(x.uri) && (!out.wouldPost.includes(x.uri) || out.postFailed.includes(x.uri))); // drop alive + handled events; keep grace-period, inconclusive, and failed/gated ones for retry
  if (!dry) { // persist the decision (real ticks only; dry runs are read-only)
    const sig = [out.liveOk, out.liveLastOk, out.pending, out.wouldPost.length, out.alive.length, out.inconclusive.length, out.posted.length, out.postFailed.length, out.makeAccepted.length, out.apAccepted.length].join("|");
    const put = env.STATE.putBatched ? env.STATE.putBatched.bind(env.STATE) : env.STATE.put.bind(env.STATE); // DO RADICAL (2026-11-19): batched (flushed once per tick by kvFlush)
    if (sig !== FO_SHADOW_SIG) { FO_SHADOW_SIG = sig; try { await put("fo:shadow:last", JSON.stringify({ ...out, at: new Date().toISOString() })); } catch {} } // write only when the decision CHANGED (was: identical write every tick)
    if (keep.length !== list.length) { try { await put("fo:pending", JSON.stringify(keep)); } catch {} }
    if (shadow) for (const uri of out.wouldPost) { const ev = fresh.find((x) => x.uri === uri); if (ev) await guardLog(env, "failover_would_post", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: " + String(ev.message || "").slice(0, 80), [ev.actor]); } // armed mode: foPost already guard-logged posted/dup/blocked/failed per event
  }
  return out;
}
async function run__0(env, dry = false) {
  const out = []; STORY_AFTER = [];
  let verified = 0; // pre-publish goal verifications this tick (cap 8 — see the verify hook below)
  let afVerified = 0; // API-Football verifications this tick (cap 8 — see the AF hook below)
  let cupFinalChecks = 0; // STEP 2: FotMob final checks this tick (cap 4 — see the cup-final re-run below)
  if (env.STATE.prefetch) await env.STATE.prefetch(ACTORS.map((a) => "last:" + a)); // one DO call for all 13 bots
  for (const actor of ACTORS) {
    const r = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${actor}&limit=20&filter=posts_no_replies`);
    if (!r.ok) continue;
    const feed = (await r.json()).feed || [];
    const key = `last:${actor}`;
    const last = await env.STATE.get(key);
    const items = feed.map((f) => f.post).filter((p) => !f_isRepost(p));
    if (!items.length) continue;
    if (!last) { // first run: remember newest, post nothing
      if (!dry) await env.STATE.put(key, items[0].indexedAt);
      continue;
    }
    const fresh = items.filter((p) => p.indexedAt > last && Date.now() - Date.parse(p.indexedAt) < MAX_AGE_MS).reverse();
    // 2026-11-22 (FT-miss radical): the 30-min age filter used to drop items SILENTLY — the feed-path Real Madrid FT aged out at ~22:34Z and the verify_unknown_ft loop just stopped, with no trace anywhere. Log every aged-out item newer than the mark so a stale drop is visible in ?review=1 instead of a silent disappearance. Capped at 3 per actor per tick (the guard log keeps the last 100 lines).
    if (!dry) { let nStale = 0; for (const p of items) { if (p.indexedAt > last && Date.now() - Date.parse(p.indexedAt) >= MAX_AGE_MS && nStale < 3) { nStale++; await guardLog(env, "stale_drop", String(p.record?.text || "").split("\n")[0], [actor, "age_min=" + Math.round((Date.now() - Date.parse(p.indexedAt)) / 60000)]); } } }
    let blockedAny = false; // 2026-11-17 v78: a tick that failed to post a fresh item must NOT advance the high-water mark, or the failed event is swallowed forever
    for (const p of fresh) {
      BAN_UAE_NT = uaeLive(env, p.record?.text || ""); // Asian Cup finals only
      let ar = toArabic(p.record?.text || "", actor);
      let isFinalPost = false; // STEP 2: this item re-passed as a new-league cup final (FotMob matchRound === 'final')
      if (!ar) {
        // 2026-11-20 (cup-final step 2): the feed carries no round info, so a
        // 0-big cup final is blocked by the sync gates above. Re-check it live:
        // if FotMob says this match IS the final of a new-league cup, re-run
        // toArabic with {isFinal: true} — KO/goals/FT/reds all pass. 'not-final'
        // stays blocked; 'unknown' (FotMob down / no match) FAILS CLOSED —
        // guardLog + hold the high-water mark so the next tick retries it
        // instead of swallowing an undecided final (v78 pattern).
        const firstLine = (p.record?.text || "").split("\n")[0];
        const scF = parseScore(firstLine.replace(/\s\((?!agg)[^)]*\)/g, ""));
        if (scF && isNewLeagueCup(scF.league, actor) && cupFinalChecks < 4) {
          cupFinalChecks++;
          const cf = await isCupFinal(env, scF);
          if (cf === "final") {
            ar = toArabic(p.record?.text || "", actor, { isFinal: true });
            if (ar) isFinalPost = true;
          } else if (cf === "unknown") {
            await guardLog(env, "cupfinal_unknown", `${scF.home} vs ${scF.away} — ${scF.league}`, [actor]);
            blockedAny = true;
          }
        }
      }
      if (!ar) { // 2026-11-24 (Botafogo radical fix): a gated drop involving a big club leaves a trace in ?review=1 — the BOT–SAO goal/FT died here with no trace at all. One line per match per day; the cup-final re-check above already ran, so a re-passed final never reaches here.
        try {
          const sc0 = parseScore((p.record?.text || "").split("\n")[0].replace(/\s\((?!agg)[^)]*\)/g, ""));
          const gk = gateDropReason(sc0, actor);
          if (gk && (bigTeam(sc0.home) || bigTeam(sc0.away))) {
            const dk = ymd(new Date()) + ":" + teamKey(sc0.home).k + "|" + teamKey(sc0.away).k + ":" + gk;
            if (!GATE_DROP_SEEN.has(dk)) { GATE_DROP_SEEN.add(dk); if (GATE_DROP_SEEN.size > 400) GATE_DROP_SEEN.clear(); await guardLog(env, "gate_drop", `${sc0.home} vs ${sc0.away} — ${sc0.league} :: gate=${gk}`, [actor]); }
          }
        } catch {}
        continue;
      }
      // 2026-11-26 (CRB–CSC radical fix, PR B): the blocklist + kill-switch
      // run FIRST for every item that passed the toArabic gate (design §5.6
      // check order: blocklist -> kill-switch -> importance gates -> truth
      // -> score confirmation -> dedupe -> publish). A blocked fixture is a
      // proven phantom: DROP it (the high-water mark advances — no retry
      // will ever post it). A kill-switched actor (trust <= 0) HOLDs every
      // item (blockedAny) until a human resets it. The pair-key block is
      // checked here (no FotMob id yet); the fmId block is checked again in
      // each hook once fixtureTruth resolves the id.
      try {
        const scB = parseScore((p.record?.text || "").split("\n")[0].replace(/\s\((?!agg)[^)]*\)/g, ""));
        if (scB && (await isBlocked(env, { home: scB.home, away: scB.away, day: ymd(new Date(p.indexedAt)) }))) { await guardLog(env, "truth_blocked", ar, [actor, scB.home + " vs " + scB.away]); continue; }
        const trB = await trustGet(env, actor);
        if (trB.score <= TRUTH_TRUST_KILL) {
          const qk = actor + ":" + ymd(new Date());
          if (!TRUTH_QUAR_SEEN.has(qk)) { TRUTH_QUAR_SEEN.add(qk); if (TRUTH_QUAR_SEEN.size > 100) TRUTH_QUAR_SEEN.clear(); await guardLog(env, "actor_quarantined", actor + " trust=0", [actor]); }
          blockedAny = true; continue;
        }
      } catch {}
      if (LG_UNMAPPED && !dry && !LG_SEEN.has(LG_UNMAPPED)) { LG_SEEN.add(LG_UNMAPPED); await guardLog(env, "league_unmapped", LG_UNMAPPED, [actor]); }
      const card = CARD; // 2026-11-24 (sports audit, JSK–MCA FT card): snapshot the card SYNCHRONOUSLY with the caption — the verify blocks below await (FotMob/Bluesky/ESPN), and a concurrent invocation's toArabic replaces the module-level CARD in the meantime; capturing after the awaits rendered a stale card (0–1 + Mahious only) under a 1–1 caption. The FT/HT branch below also re-asserts the score from the caption.
      // 2026-11-20 (Sétif false goal): pre-publish verification — a feed goal contradicted by
  // FotMob never publishes. Fail open: only a proof drops it. Runs BEFORE resolve() (saves
  // the name lookups) and BEFORE every dedupe claim (a dropped goal claims nothing and is
  // never retried — the high-water mark advances past it, blockedAny stays false).
  // Caps: 8 verifications per tick, only goals with indexedAt age < 30 min (was < 15:
  // a goal verified at 15–30 min used to post UNVERIFIED — the same hole C2 was).
  // 2026-11-24 (Al-Sadd Waad 22' + phantom Ronaldo 35'): an UNCONFIRMED verdict
  // (U3-settle / U4-late-unconfirmed — FotMob simply has not listed the goal yet)
  // now HOLDS the high-water mark (blockedAny) instead of posting: the item is
  // re-checked on the next tick, and posts the moment FotMob confirms it (C1).
  // A goal FotMob never lists is held until the 30-min freshness filter ages it
  // out — never posted. U1/U2 unknowns (FotMob down / no match / blind clock)
  // still FAIL OPEN and post as today: a FotMob outage must not stall the feed.
  // 2026-11-25 (Leipzig Nusa 90+4' posted 6 min AFTER the FT post): a live-goal post must never go out once the FT for its match is already posted — the FT post already told the story. Drop it (logged), never a stale live-goal post. The FT sweep stays the only post-FT goal route. Checked before verification: it needs only the FotMob id (fmFindMatch reads the cached day bundle).
  if (ar.startsWith("⚽")) {
    try {
      const firstLine0 = (p.record?.text || "").split("\n")[0];
      const sc0a = parseScore(firstLine0.replace(/\s\((?!agg)[^)]*\)/g, ""));
      if (sc0a) {
        const fmid0 = await fmFindMatch(env, sc0a, feedLeagueKey(sc0a.league, actor));
        if (fmid0 && ((await env.STATE.get("ev:ft:fm" + fmid0)) || (await env.STATE.get("mcft:" + fmid0)))) {
          await guardLog(env, "goal_after_ft", ar, [actor, "fm" + fmid0]); continue;
        }
      }
    } catch {}
  }
  let goalMid = null; // 2026-11-24 (feed retraction): FotMob id of the verified goal, for the match-keyed posted record (parallel to ftMid/htMid)
  let goalVMin = null; // 2026-11-25 (Leipzig Nusa "90" vs "90+4"): the verified stoppage minute, when verification confirms one
  let truthOutage = false; // 2026-11-26 (radical fix, PR B): a total FotMob outage posts this goal/FT text-only (the design's one fail-open) — the card step forces image="" for it
  if (ar.startsWith("⚽") && verified < 8) {
    const firstLine = (p.record?.text || "").split("\n")[0];
    const sc0 = parseScore(firstLine.replace(/\s\((?!agg)[^)]*\)/g, ""));
    const gt = goalInfo(firstLine);
    const ageMin = (Date.now() - Date.parse(p.indexedAt || "")) / 60000;
    if (sc0 && gt && ageMin < 30) {
      verified++;
      // 2026-11-26 (CRB–CSC radical fix, PR B): the fixture-truth gate runs
      // BEFORE the goal confirmation (design §5 check order). A goal for a
      // fixture FotMob says never started is a CONTRADICTION, not an
      // unconfirmed goal: DROP it + blocklist + trust −25 (the old hook
      // held it 25 min as U3/U4, then dropped it silently — the phantom
      // goal never got a blocklist entry). "finished" is NOT a drop here
      // (a late-reported goal for a finished match may be real —
      // verifyFeedGoal decides from the events). Not-started/absent/
      // unknown HOLD for the next tick; only a total FotMob outage posts,
      // TEXT-ONLY, audit-queued (the design's one fail-open — truthOutage
      // forces image="" at the card step below).
      const tG = await fixtureTruth(env, { home: sc0.home, away: sc0.away, league: sc0.league, actor });
      if (TRUTH_DROP_STATES.includes(tG.state)) {
        await guardLog(env, "truth_" + tG.state, ar, [actor, tG.why]);
        if (!dry) { await truthBlockWrite(env, { fmId: tG.fmId, home: sc0.home, away: sc0.away, day: ymd(new Date(p.indexedAt)), reason: tG.state, actor }); await trustDec(env, actor, TRUTH_TRUST_DEC_TRUTH, "truth_" + tG.state); }
        continue;
      }
      if (tG.fmId && (await isBlocked(env, { fmId: tG.fmId }))) { await guardLog(env, "truth_blocked", ar, [actor, "fm" + tG.fmId]); continue; }
      if (tG.state === "unknown" && tG.outage) { truthOutage = true; }
      else if (TRUTH_HOLD_STATES.includes(tG.state)) { await guardLog(env, "truth_" + tG.state, ar, [actor, tG.why]); blockedAny = true; continue; }
      const v = truthOutage ? { v: "confirmed", why: "outage-text-only", mid: tG.fmId } : await verifyFeedGoal(env, sc0, goalMin(gt.min), gt.team, actor); goalMid = v.mid || null; if (v.v === "confirmed" && v.mmin) goalVMin = v.mmin; // 2026-11-21 (class 14): true minute ("90+4" -> 94), not parseInt's 90
      if (v.v === "contradicted") { await guardLog(env, "verify_drop_goal", ar, [actor, v.why]); if (!dry) { try { await trustDec(env, actor, TRUTH_TRUST_DEC_SCORE, "truth_score_mismatch"); } catch {} } continue; }
      if (v.v === "unknown" && (v.why === "U3-settle" || v.why === "U4-late-unconfirmed")) {
        const holdK = "hold:" + actor + ":" + (await sha16(evKey("goal", ar)));
        const firstSeen = parseInt((await env.STATE.get(holdK)) || "0") || Date.now();
        if (!((await env.STATE.get(holdK)) || "")) { try { await env.STATE.put(holdK, String(firstSeen), { expirationTtl: 2100 }); } catch {} }
        const heldMin = Math.round((Date.now() - firstSeen) / 60000);
        await guardLog(env, "verify_hold_goal", ar, [actor, v.why, "held_min=" + heldMin]);
        if (heldMin >= 25) { await guardLog(env, "verify_drop_unconfirmed", ar, [actor, v.why, "held_min=" + heldMin]); continue; } // 25-min deadline: FotMob + ESPN both unlisted for 25 min — drop EXPLICITLY (logged) instead of silently ageing out at MAX_AGE_MS. A real goal this late is recovered by mustCoverTick's late recovery, not by an unverified post.
        blockedAny = true; continue;
      }
      if (v.v === "confirmed" && !truthOutage) { try { await trustBump(env, actor); } catch {} } // 2026-11-26 (radical fix, PR B): a truth-confirmed goal feeds the actor's trust streak
    }
  } else if (ar.startsWith("⚽")) { try { await guardLog(env, "verify_cap_hold", ar, [actor, "verified=" + verified]); } catch {} blockedAny = true; continue; } // 2026-11-25 (Leipzig Nusa posted UNVERIFIED — the shared 8/tick cap silently skipped verification on a busy UCL night): a goal the cap skipped must HOLD for the next tick, never post unverified. The 30-min freshness filter bounds the hold.
  // 2026-11-25 (Leipzig Nusa "90" vs FotMob/ESPN "90+4"): when verification confirms the goal with a stoppage minute, render the VERIFIED minute, not the actor's truncated base minute. Only the stoppage-alias case rewrites (mmin present and different); a plain C1/C4 confirm keeps the actor minute.
  if (goalVMin) {
    try {
      const firstLineV = (p.record?.text || "").split("\n")[0];
      const gtV = goalInfo(firstLineV);
      if (gtV && gtV.min && goalVMin !== gtV.min && ar.includes("في الدقيقة " + gtV.min)) {
        ar = ar.replace("في الدقيقة " + gtV.min, "في الدقيقة " + goalVMin);
        if (card && card.goal) card.goal.min = goalVMin; // emerald card uses card.goal.min
        if (card && card.sub && card.sub.includes("في الدقيقة " + gtV.min)) card.sub = card.sub.replace("في الدقيقة " + gtV.min, "في الدقيقة " + goalVMin); // legacy card uses sub (2026-11-26 sports audit: the OG post's card kept the actor's minute)
      }
    } catch {}
  }
  // 2026-11-21 (API-Football second verifier, Momo "اربطو"): EGY_BIG3 goals get a
  // second opinion from API-Football (Egypt PL 233, CAF CL 12 — resolved from the
  // FotMob day bundle, no extra HTTP). Runs AFTER the FotMob hook above, BEFORE
  // resolve() and BEFORE every dedupe claim (a dropped goal claims nothing and is
  // never retried — the high-water mark advances past it, blockedAny stays false).
  // Fail open: only a PROVEN contradiction drops the goal; a missing key, a
  // mapping miss or any API error posts exactly as today. Skipped in dry mode
  // (100 req/day budget). Cap 8 verifications/tick; at most 2 AF calls each.
  if (ar.startsWith("⚽") && !dry && afVerified < AF_CAP) {
    const firstLine = (p.record?.text || "").split("\n")[0];
    const sc0 = parseScore(firstLine.replace(/\s\((?!agg)[^)]*\)/g, ""));
    const gt = goalInfo(firstLine);
    const ageMin = (Date.now() - Date.parse(p.indexedAt || "")) / 60000;
    if (sc0 && gt && ageMin < 15) {
      const afLg = await afLeagueForFm(env, sc0);
      if (afLg) {
        afVerified++;
        const v = await verifyAfGoal(env, sc0, goalMin(gt.min), gt.team, afLg);
        if (v.v === "skip") await guardLog(env, "af_skip", ar, [actor, v.why]);
        else if (v.v === "contradicted") { await guardLog(env, "af_drop_goal", ar, [actor, v.why]); continue; }
        else if (v.v === "unknown") await guardLog(env, "af_unknown", ar, [actor, v.why]);
        else await guardLog(env, "af_confirmed", ar, [actor, v.why]);
      }
    }
  }
  // 2026-11-20 RADICAL (Troyes FT): FTs are verified too — an FT whose final
  // score FotMob contradicts (or cannot confirm) NEVER posts. FAIL-CLOSED:
  // "unknown" (FotMob down / no match / league mismatch) drops the FT and holds
  // the high-water mark (blockedAny) so the next tick retries it — an FT is a
  // summary, not a race; a late correct FT beats an early wrong one. The
  // verified FotMob match id is kept for the canonical dedupe key below.
  let ftMid = null;
  if (ar.startsWith("🏁") && verified < 8) {
    const firstLine = (p.record?.text || "").split("\n")[0];
    const sc0 = parseScore(firstLine.replace(/\s\((?!agg)[^)]*\)/g, ""));
    const ageMin = (Date.now() - Date.parse(p.indexedAt || "")) / 60000;
    if (sc0 && ageMin < 30) {
      verified++;
      // 2026-11-26 (CRB–CSC radical fix, PR B): the fixture-truth gate runs
      // BEFORE the FT confirmation (design §5 check order), and it is the
      // F4 race fix: an FT claimed while FotMob still says the match is
      // LIVE is HELD (truth_not_finished_yet), never dropped — the old
      // P3-not-finished verdict dropped it permanently, so a real FT that
      // arrived seconds before FotMob's flip was lost (the P3 guard below
      // is belt-and-braces for the same race). A postponed/cancelled/
      // suspended/abandoned fixture DROPs the FT + blocklist + trust −25.
      // Not-started/absent/unknown HOLD; only a total FotMob outage posts,
      // TEXT-ONLY, audit-queued (truthOutage forces image="" below).
      const tF = await fixtureTruth(env, { home: sc0.home, away: sc0.away, league: sc0.league, actor });
      if (TRUTH_DROP_STATES.includes(tF.state)) {
        await guardLog(env, "truth_" + tF.state, ar, [actor, tF.why]);
        if (!dry) { await truthBlockWrite(env, { fmId: tF.fmId, home: sc0.home, away: sc0.away, day: ymd(new Date(p.indexedAt)), reason: tF.state, actor }); await trustDec(env, actor, TRUTH_TRUST_DEC_TRUTH, "truth_" + tF.state); }
        continue;
      }
      if (tF.state === "live") { await guardLog(env, "truth_not_finished_yet", ar, [actor, tF.why]); blockedAny = true; continue; }
      if (tF.fmId && (await isBlocked(env, { fmId: tF.fmId }))) { await guardLog(env, "truth_blocked", ar, [actor, "fm" + tF.fmId]); continue; }
      if (tF.state === "unknown" && tF.outage) { truthOutage = true; }
      else if (TRUTH_HOLD_STATES.includes(tF.state)) { await guardLog(env, "truth_" + tF.state, ar, [actor, tF.why]); blockedAny = true; continue; }
      const v = truthOutage ? { v: "confirmed", why: "outage-text-only", mid: tF.fmId } : await verifyFeedFt(env, sc0, actor);
      if (v.v === "contradicted") { if (v.why === "P3-not-finished") { await guardLog(env, "truth_not_finished_yet", ar, [actor, v.why]); blockedAny = true; continue; } await guardLog(env, "verify_drop_ft", ar, [actor, v.why]); if (!dry) { try { await trustDec(env, actor, TRUTH_TRUST_DEC_SCORE, "truth_score_mismatch"); } catch {} } continue; }
      if (v.v === "unknown") { await guardLog(env, "verify_unknown_ft", ar, [actor, v.why]); blockedAny = true; continue; }
      if (v.v === "confirmed" && !truthOutage) { try { await trustBump(env, actor); } catch {} } // 2026-11-26 (radical fix, PR B): a truth-confirmed FT feeds the actor's trust streak
      ftMid = v.mid || null;
    }
  } else if (ar.startsWith("🏁")) { try { await guardLog(env, "verify_cap_hold", ar, [actor, "ft", "verified=" + verified]); } catch {} blockedAny = true; continue; } // 2026-11-25 (Leipzig verify-cap hole): an FT the cap skipped must HOLD for the next tick, never post unverified.
  // 2026-11-21 (duplicate Nice-PSG HT — stable HT identity, v138/FT
  // pattern): HT gets the same canonical fixture-id dedupe as FT.
  // Identity lookup ONLY, not verification: an unresolvable HT still
  // posts via the text key below, so a FotMob outage can never swallow
  // an HT. fmFindMatch is league-filtered (feedLeagueKey), same as FT.
  let htMid = null;
  if (ar.startsWith("⏸️") && verified < 8) {
    const firstLine = (p.record?.text || "").split("\n")[0];
    const sc0 = parseScore(firstLine.replace(/\s\((?!agg)[^)]*\)/g, ""));
    const ageMin = (Date.now() - Date.parse(p.indexedAt || "")) / 60000;
    if (sc0 && ageMin < 30) {
      verified++;
      try { htMid = await fmFindMatch(env, sc0, feedLeagueKey(sc0.league, actor)); } catch {}
    }
  } else if (ar.startsWith("⏸️")) { try { await guardLog(env, "verify_cap_hold", ar, [actor, "ht", "verified=" + verified]); } catch {} blockedAny = true; continue; } // 2026-11-25 (Leipzig verify-cap hole): an HT the cap skipped must HOLD for the next tick, never post unverified.
  // 2026-11-26 (CRB–CSC phantom KO): KO fixture-status gate — a feed KICKOFF
  // for a fixture FotMob says never started must never post. This REPLACES the
  // 2026-11-25 identity-only lookup (which let an unresolvable KO post via the
  // pair key): the KO now consumes a verify-budget slot like FT/HT, and an
  // unknown verdict HOLDS the high-water mark (blockedAny) so the next tick
  // retries it while fresh. A contradicted verdict (postponed/cancelled/
  // finished) DROPS it — the fixture cannot become a kickoff later. The
  // score-suspect check below is the second line: a KO claiming non-0–0 with
  // no goal the bot itself posted for this fixture is internally inconsistent
  // (the phantom KO arrived already 1–0 with no prior goal item) — drop it.
  let koMid = null;
  if (ar.startsWith("🔔") && verified < 8) {
    const firstLine = (p.record?.text || "").split("\n")[0];
    const sc0 = parseScore(firstLine.replace(/\s\((?!agg)[^)]*\)/g, ""));
    const ageMin = (Date.now() - Date.parse(p.indexedAt || "")) / 60000;
    if (sc0 && ageMin < 30) {
      verified++;
      const v = await verifyFeedKo(env, sc0, actor);
      if (v.v === "contradicted") { await guardLog(env, "ko_status_drop", ar, [actor, v.why]); if (!dry) { await koDropMark(env, sc0.home, sc0.away, ymd(new Date(p.indexedAt))); await truthBlockWrite(env, { fmId: v.mid, home: sc0.home, away: sc0.away, day: ymd(new Date(p.indexedAt)), reason: v.why, actor }); await trustDec(env, actor, TRUTH_TRUST_DEC_TRUTH, v.why); } continue; }
      if (v.v === "unknown") { await guardLog(env, "ko_status_fail", ar, [actor, v.why]); blockedAny = true; continue; }
      koMid = v.mid || null;
      if (!dry) { try { await trustBump(env, actor); } catch {} } // 2026-11-26 (radical fix, PR B): a truth-confirmed KO feeds the actor's trust streak
      if ((+sc0.hs || 0) + (+sc0.as || 0) > 0) { // non-0–0 KO: only a goal the bot itself posted explains it
        let nPosted = 0;
        try { if (koMid) { const pm = await postedGoalMinutes(env, koMid); nPosted = [...(pm || new Map()).values()].reduce((n, ms) => n + (ms || []).length, 0); } } catch {}
        if (!nPosted) { await guardLog(env, "ko_score_suspect", ar, [actor, "fm" + koMid, `ko=${sc0.hs}-${sc0.as}`]); await guardLog(env, "truth_score_mismatch", ar, [actor, "fm" + koMid, `ko=${sc0.hs}-${sc0.as}`]); if (!dry) { await koDropMark(env, sc0.home, sc0.away, ymd(new Date(p.indexedAt))); await truthBlockWrite(env, { fmId: koMid, home: sc0.home, away: sc0.away, day: ymd(new Date(p.indexedAt)), reason: "truth_score_mismatch", actor }); await trustDec(env, actor, TRUTH_TRUST_DEC_SCORE, "truth_score_mismatch"); } continue; }
      }
    } else if (!sc0 && ageMin < 30) { await guardLog(env, "ko_status_fail", ar, [actor, "U1-unparseable"]); blockedAny = true; continue; } // unparseable KO line (unreachable in practice: toArabic already parsed it) — hold, never post blind
  } else if (ar.startsWith("🔔")) { try { await guardLog(env, "verify_cap_hold", ar, [actor, "ko", "verified=" + verified]); } catch {} blockedAny = true; continue; } // 2026-11-26 (Leipzig verify-cap hole, KO edition): a KO the cap skipped must HOLD for the next tick, never post unverified.
      if ((ar.startsWith("🏁") || ar.startsWith("⏸️")) && card) { // FT + HT: scorers (names + minutes) in the caption AND on the card
        try {
          const sc0 = parseScore((p.record?.text || "").split("\n")[0].replace(/\s\((?!agg)[^)]*\)/g, "")) || (card && card.homeEn && card.awayEn && card.hs != null && card.as != null ? { home: card.homeEn, away: card.awayEn, hs: String(card.hs), as: String(card.as), league: card.lgEn || "" } : null); // 2026-11-16: HT/FT scorers — parseScore needs ". " after the away team; the HT first line often ends at the score, so fall back to the already-parsed CARD (Sudan-Senegal HT 2026-11-16 posted with no scorers at all)
          if (sc0 && card) { card.hs = sc0.hs; card.as = sc0.as; } // 2026-11-24 (sports audit, JSK–MCA FT card): the card score IS the caption score — re-assert it from the parsed FT/HT line so a stale snapshot can never render a different score than the caption (the caption itself is the verified text).
          let postedMins = null; // 2026-11-23 (item 1): the minutes the bot itself posted (mcgoal: markers) beat the feed's minutes — ftMid/htMid is the FotMob id resolved above; a failed lookup fails open to feed minutes
          try { const mid = ftMid || htMid; if (mid) postedMins = await postedGoalMinutes(env, mid); } catch {}
          let texts = [], cur = "", blk = "";
          try { // v87 (audit §13.5, radical): the feed fetch below used to share the outer try with the ESPN/FotMob fallback — one Bluesky failure (timeout/rate-limit) aborted the WHOLE scorers block, so the independent fallback never ran and 8 FTs + 5 HTs posted with no scorers. The feed is now isolated: a feed failure leaves blk="" and the fallback still runs.
          for (let pg = 0; pg < 6 && !blk; pg++) { // deeper than 3: a busy feed buries the goals (Uganda-Botswana 2026-11-14: both goals past post 100)
            const j2 = await (await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${actor}&limit=100&filter=posts_no_replies${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`)).json();
            texts = texts.concat((j2.feed || []).map((f) => f.post?.record?.text || "")); cur = j2.cursor;
            LAST_SC = null;
            blk = sc0 ? scorersBlock(texts, sc0, postedMins) : "";
            if (!cur) break;
          }
          } catch {}
          let fb = null;
          // 2026-11-25 (Feyenoord 0-1 Porto FT listed phantom "ناكهو 88'" — scorersBlock trusted one unverified actor post while the real Targhaline OG 2' was absent): when the feed block is non-empty, verify it against the structured source (FotMob via ftMid/htMid — fmDetails is per-invocation cached, zero extra fetches — else ESPN/FotMob fallback). On ANY disagreement the structured list wins (it derives team/minute/OG from the same event the score was verified against); the feed list is kept only when it agrees (portrait path intact). A missing/incomplete structured list fails open to the feed list (FotMob lag must not swallow scorers).
          if (blk && sc0) {
            try {
              let structured = null;
              const smid = ftMid || htMid;
              if (smid) { const sdet = await fmDetails(env, smid); if (sdet) structured = fmScorersFrom(sdet, sc0, postedMins); }
              if (!structured) structured = await espnScorersFallback(env, sc0, postedMins);
              if (structured && structured.blk && structured.blk !== blk) {
                await guardLog(env, "ft_scorers_feed_mismatch", ar, [actor, "feed-vs-structured"]);
                fb = structured; blk = "";
              }
            } catch {}
          }
          if (!blk && sc0) { try { fb = await espnScorersFallback(env, sc0, postedMins); } catch {} } // feed has no goal posts: ESPN/FotMob fallback (names + minutes)
          if (!blk && !fb && sc0) { // 2026-11-16 (Momo: Kazakhstan-Slovakia FT posted with NO scorers — the 90+7' goal had not landed in the data sources when the FT was processed) — one retry after 45 s; a late goal's data usually lands within a minute, and a missing scorer list is worse than a 45 s delay
            try { await new Promise((res) => setTimeout(res, 45000)); fb = await espnScorersFallback(env, sc0, postedMins); } catch {}
          }
          if (blk || fb) {
            const ins = blk || fb.blk;
            ar = ar.includes("\n\n🏆") ? ar.replace("\n\n🏆", ins + "\n\n🏆") : ar.replace("\n\n#[[", ins + "\n\n#[[");
            card.hsc = blk ? LAST_SC.home.join("\n") : fb.home.join("\n"); card.asc = blk ? LAST_SC.away.join("\n") : fb.away.join("\n");
            if (blk && ar.startsWith("🏁")) { try { const st = ftStar(LAST_SC.goals, LAST_SC.sc); if (st) card.pp = await portraitFor(env, st); } catch {} } // FT scorer portrait (Wikimedia library, else none)
          }
        } catch {}
      }
      ar = tagify(await resolve(ar, env));
      if (isBanned(ar)) continue;
      const kind = ar.startsWith("⚽") ? "goal" : ar.startsWith("🏁") ? "ft" : ar.startsWith("🔔") ? "ko" : ar.startsWith("⏸️") ? "ht" : ar.startsWith("🟥") ? "red" : (ar.includes("VAR") || ar.includes("إلغاء الهدف") || ar.includes("تقنية الفيديو")) ? "var" : "pen";
      const goalSc = kind === "goal" ? parseScore((p.record?.text || "").split("\n")[0].replace(/\s\((?!agg)[^)]*\)/g, "")) : null;
      const goalGt = kind === "goal" ? goalInfo((p.record?.text || "").split("\n")[0]) : null; // English actor text (goalInfo parses English) — NOT the Arabic caption ar
      const postAgeMin = (Date.now() - Date.parse(p.indexedAt || "")) / 60000; // actor-indexed age at post time, for the goal_late_post SLA log (the verify hook's ageMin is block-scoped there)
      const top = topLine((p.record?.text || "").split("\n")[0], card); // audit 2026-10-28: teams, not substrings
      const arab = card && card.homeEn && (CX_ARAB_NT.test(card.homeEn) || CX_ARAB_NT.test(card.awayEn)); // Arab matches -> detailed even when not top
      const sauBothBig = card && card.homeEn && isSauDomestic(card.lgEn, actor) && sauImportantMatch(card.homeEn, card.awayEn, card.lgEn, actor); // 2026-11-20 (Step 4): Saudi KOs come ONLY via the feed (kickoffTick excludes src leagues) and no Saudi club is in TOP_TEAMS — without this, a both-big Saudi KO/HT would be dropped by the kind gate below. Both-big = top for this gate only.
      if (!top && !arab && !sauBothBig && !isFinalPost && kind !== "ft" && kind !== "goal" && kind !== "red") continue; // 2026-11-17 v84 (audit §13.5, radical): the gate dropped 20+ goals + a red card for followed-competition matches (AFCON qualifiers, friendlies) whose FTs the bot already posts — a goal/red the actors report for a match the bot covers with an FT must post. Goals/reds stay tier C, so the day-cap still limits the volume; KOs/HTs keep the gate (KOs are kickoffTick's job, HTs are lower priority). STEP 2: a cup-final KO passes too (isFinalPost).
      // 2026-11-26 (CRB–CSC phantom half): a goal/HT whose KO was DROPPED as
      // phantom is suspect — the phantom HT 1–1 followed a KO the status gate
      // dropped (postponed fixture). Scoped to the DROP MARKER, deliberately
      // NOT to "no KO posted": a goal/HT whose KO simply never posted (bot
      // down, FotMob lag, KO aged out on hold) still posts on its own
      // verification — the old contract stands (ht-canonical F1: "HT posts
      // even with no fixture resolution"). The first design (require a KO
      // marker) broke 22 checks across 7 existing test files, all on
      // legitimate goals/HTs in envs where no KO was ever posted — the marker
      // design catches the phantom follow-up and nothing else. The marker is
      // the pair key the dropped KO carried, checked on the item day and the
      // previous day. HOLD (blockedAny) so the follow-up ages out with the
      // phantom. Skipped in dry mode (dry claims nothing, so no marker could
      // exist — dry previews keep today's behaviour).
      if (!dry && (kind === "goal" || kind === "ht") && (top || arab || sauBothBig || isFinalPost) && card && card.homeEn && card.awayEn) {
        const koDay = ymd(new Date(p.indexedAt));
        let koBad = false;
        try { koBad = await koDroppedFor(env, { home: card.homeEn, away: card.awayEn, league: card.lgEn || "" }, koDay); } catch {}
        if (koBad) { await guardLog(env, "ko_missing", ar, [actor, kind, "ko-dropped-phantom"]); blockedAny = true; continue; }
      }
      // owner 2026-11-14: kickoff posts EVEN when the lineup card is already out (KO_MERGE suppression removed — the lineup and the kickoff are different posts)
      if (kind === "ht" || kind === "red" || kind === "var" || kind === "pen") {
      // 2026-11-26 (CRB–CSC radical fix, PR B): HT/red/VAR/pen have no
      // verify hook of their own, so the fixture-truth gate runs HERE,
      // after gate #2 (ko_missing) and before the day-cap — gate #2 must
      // fire first, or the phantom half's HT would drop (mark advances)
      // instead of holding (the E6 contract: a held HT does not advance
      // the high-water mark). A postponed/cancelled/suspended/abandoned
      // fixture DROPs the item + blocklist + trust −25. Not-started/absent/
      // unknown HOLD (blockedAny); an outage HOLDS these kinds too — the
      // outage fail-open covers goals/FTs ONLY, never a red/VAR/pen.
      // Live/finished PASS to the item's own verification (the scorers
      // block / stats guard decide the content, not the truth gate).
      {
        const scH = parseScore((p.record?.text || "").split("\n")[0].replace(/\s\((?!agg)[^)]*\)/g, "")) || (card && card.homeEn && card.awayEn ? { home: card.homeEn, away: card.awayEn, league: card.lgEn || "", hs: card.hs != null ? String(card.hs) : "0", as: card.as != null ? String(card.as) : "0" } : null);
        if (scH) {
          const tH = await fixtureTruth(env, { home: scH.home, away: scH.away, league: scH.league, actor });
          if (TRUTH_DROP_STATES.includes(tH.state)) {
            await guardLog(env, "truth_" + tH.state, ar, [actor, tH.why]);
            if (!dry) { await truthBlockWrite(env, { fmId: tH.fmId, home: scH.home, away: scH.away, day: ymd(new Date(p.indexedAt)), reason: tH.state, actor }); await trustDec(env, actor, TRUTH_TRUST_DEC_TRUTH, "truth_" + tH.state); }
            continue;
          }
          if (tH.fmId && (await isBlocked(env, { fmId: tH.fmId }))) { await guardLog(env, "truth_blocked", ar, [actor, "fm" + tH.fmId]); continue; }
          if (TRUTH_HOLD_STATES.includes(tH.state) || (tH.state === "unknown" && tH.outage)) { await guardLog(env, "truth_" + tH.state, ar, [actor, tH.why]); blockedAny = true; continue; }
        }
      }
      }
      CAP_TIER = top && kind === "ft" ? "A" : top && kind === "ko" ? "B" : "C";
      if (!dry && !(await dayCap(env, top && (kind === "ft" || kind === "ko")))) { CAP_TIER = ""; blockedAny = true; continue; } // 2026-11-17 v78: cap-blocked = retryable, do not swallow
      CAP_TIER = "";
      let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/${kind}.jpg`;
      if (truthOutage) { image = ""; if (!dry) { try { await guardLog(env, "truth_outage", ar, [actor, kind]); } catch {} } } // 2026-11-26 (radical fix, PR B): the outage fail-open posts TEXT-ONLY (no card) — the audit (PR D) re-checks it
      else if (card) { for (const k of ["home", "away", "sub", "hsc", "asc"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, ""); if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, actor);
        // 2026-11-25 (Nusa goal card rendered the literal placeholder "{{P:Antonio Nusa@@RB Leipzig}}"): the structured goal/red fields were never resolved — only home/away/sub/hsc/asc are. Resolve them the same way so no placeholder ever reaches a card URL.
        if (card.goal) { if (card.goal.player) card.goal.player = await resolve(card.goal.player, env); if (card.goal.team) card.goal.team = await resolve(card.goal.team, env); }
        if (card.red) { if (card.red.player) card.red.player = await resolve(card.red.player, env); if (card.red.team) card.red.team = await resolve(card.red.team, env); }
        let merged = null; // 2026-11-21 item 56b (Momo: stats INSIDE the FT card — the 16 Nov "FT always standard, merged is HT-only" premise is REVERSED): merged stats card on HT and FT; never a separate stats post
        if ((kind === "ht" || kind === "ft") && card.hcr && card.acr && card.lgEn) { try { const st = await espnStatsFor(env, { home: card.homeEn, away: card.awayEn, league: card.lgEn, hs: card.hs, as: card.as }, kind); const smid = ftMid || htMid; const sdet = smid ? await fmDetails(env, smid) : null; const sg = verifyFtStats(sdet, st, kind); if (sg.ok && st) { const { _period, ...clean } = st; card.stats = clean; merged = statsCardUrl(kind, card); } else if (kind === "ft") { await guardLog(env, "ft_stats_stale", ar, [actor, sg.why, smid ? "fm" + smid : ""]); if (sg.holdable && !dry) { const hn = await ftStatsHold(env, smid || (card.homeEn + "|" + card.awayEn)); if (hn <= 2) { await capUndo(env); blockedAny = true; continue; } await guardLog(env, "ft_stats_stale", ar, [actor, "held_2ticks_degraded", smid ? "fm" + smid : ""]); } } } catch {} } // 2026-11-24 (stale FT stats): guard rejects a non-All / stale FT block — the plain FT card posts (score/scorers verified, stats dropped), never a stale stats card; a not-yet-landed All block holds the high-water mark (blockedAny) for <=2 ticks, then degrades to plain. _period is stripped before any renderer sees the stats. (HT: a failed guard degrades silently to the plain card, as before — no ft_stats_stale log.)
        image = await cardImageFor(env, kind, card, actor, dry, merged, ar); if (!image && !dry) { try { await guardLog(env, "post_text_only", ar, [actor, kind]); } catch {} } // 2026-11-25: a post going out text-only must be loud in the guard log, never silent
      } // 2026-11-24 emerald swap: cardImageFor owns the flip + loud-fail (legacy chain byte-identical when CARD_TEMPLATE=legacy)
      CLAIM_CRIT = !!top; // KV guard v2: TOP events still go out if every dedupe store is down
      let evK = "", evgK = [], skK = "", skFmK = ""; // 2026-11-17 v78: retain the shared KO key so a failed post can release it; v81: evgK is now the ARRAY of minute keys (exact ±1) from claimMinKeys; 2026-11-25: skFmK is the canonical fm KO key, released on the same failure paths as skK.
      try { // 2026-11-22 (Bellingham orphan): everything from the evK claim to the publish runs inside this try — a throw in between (subrequest budget, DO error) used to kill the whole tick and orphan the 6h claim, and the next tick swallowed the event as dup_event. The catch below releases every claim and holds the mark so the item retries next tick.
      if (!dry && kind === "ko" && card && card.homeEn && card.awayEn) { // 2026-11-16 (radical): shared KO dedupe — the detector may already have posted this match (Somalia-Ghana 2x). Match-identity key, not caption-based.
        const sk = koSharedKey(card.homeEn, card.awayEn, ymd(new Date(p.indexedAt)));
        if (!(await claimOnce(env, sk, 6 * 3600, actor))) { await guardLog(env, "dup_ko_shared", ar, [actor]); await capUndo(env); continue; }
        skK = sk; // 2026-11-17 v78: claim succeeded — retain it for release on failure
        if (koMid) { // 2026-11-25 (Sabah FA/FK split): the pair key above is spelling-derived — the NEXT unseen suffix splits it again. The FotMob id cannot split, so claim it too; the detector claims the same key. A dup here means the other path already posted — release our pair key (we posted nothing) and stop, exactly like a pair-key dup.
          const skFm = koFmKey(ymd(new Date(p.indexedAt)), koMid);
          if (!(await claimOnce(env, skFm, 6 * 3600, actor))) { await guardLog(env, "dup_ko_shared", ar, [actor, "fm" + koMid]); await capUndo(env); await unclaim(env, skK); skK = ""; continue; }
          skFmK = skFm;
        }
      }
      if (!dry && env.EV_DEDUPE !== "false") { evK = (kind === "ft" && ftMid) ? ("ev:ft:fm" + ftMid) : (kind === "ht" && htMid) ? ("ev:ht:fm" + htMid) : ("ev:" + (await sha16(evKey(kind, ar)))); /* 2026-11-20 RADICAL: FT dedupe is canonical — the feed FT (ESTAC Troyes -> إستاك ترويس) and the must-cover FT (Troyes -> تروا) now share ONE key, so both paths can never post the same FT. 2026-11-21: HT likewise (duplicate Nice-PSG HT) — ev:ht:fm<htMid> is rendering-independent (no caption text, no day), so a future name-table drift or a UTC-day-boundary split cannot re-open the double-post; htMid null falls back to the text key. */ if (!(await claimOnce(env, evK, evClaimTtl(kind), actor))) { await guardLog(env, "dup_event", ar, [actor]); await capUndo(env); continue; } } // 2026-11-17 v89: claim TTL 6h -> 30 min (matches MAX_AGE_MS) — a tick that times out after claiming (Worker overload, ?dry=1 hit 90s) orphaned the claim for 6h and poisoned the event; 30 min lets orphans self-heal inside the processable window. 2026-11-20 (duplicate Ronaldo goal): GOALS keep 6h — the feed/mustCover cross-path dedupe must survive past 30 min (the duplicate fired 37 min after the original); the stable mcgoal marker + the fixed stale guard bound the orphan risk. 2026-11-25 (duplicate Sabah-Barcelona HT): HT/FT/RED join goals at 6h via evClaimTtl — the duplicate fired 41 min after the original, past the 30-min TTL; the orphan rationale does not re-open (same-tick publish + the Bellingham try/catch releases every claim on any throw between claim and publish; HT/FT are single-instance per match and reds are per-player/minute keys).
      if (!dry && env.EV_DEDUPE !== "false") { const mk = await claimMinKeys(env, kind, ar, actor, evClaimTtl(kind)); if (mk === null) { await guardLog(env, kind === "goal" ? "dup_goal_min" : "dup_min", ar, [actor]); await capUndo(env); if (evK) await unclaim(env, evK); continue; } evgK = mk; } // 2026-11-17 v81: minute claim for ALL minute-bearing kinds (was goal-only in v74) — Saudi red card 50' + 51' proved cards need it too; ±1 tolerance inside claimMinKeys
      out.push({ actor, message: ar, image });
      if (!dry) await foRecord(env, { uri: p.uri, actor, kind, eventTime: p.indexedAt, message: ar.split("\n")[0], full: ar, image, seenAt: new Date().toISOString() }); // failover: record the postable event for the liveness evaluation (full = whole post text for the armed live-post path; message = headline for logs)
      const storyable = top && (kind === "goal" || kind === "ft" || kind === "ko");
      if (!dry && env.ENABLED === "true" && env.MAKE_WEBHOOK) {
        const okb = await bufferPost(env, ar, image);
        if (okb === true && storyable) STORY_AFTER.push({ kind, text: ar.split("\n")[0], card: image });
        if (okb === true) { try { const psc = parseScore(ar); await postFixtureRecord(env, { fmId: kind === "goal" ? goalMid : kind === "ft" ? ftMid : kind === "ht" ? htMid : kind === "ko" ? koMid : null, home: (card && card.homeEn) || (psc && psc.home) || "", away: (card && card.awayEn) || (psc && psc.away) || "", day: ymd(new Date(p.indexedAt)), league: (card && card.lgEn) || (psc && psc.league) || "", kind, score: psc ? psc.hs + "-" + psc.as : "", postId: "", actor, via: "feed" }); } catch {} } // DESIGN §7.1: every published post gets a posted-fixture row (the phantom audit's input)
        if (okb) { if (okb !== true) { await capUndo(env); if (evK) await unclaim(env, evK); await unclaimAll(env, evgK); if (skK) await unclaim(env, skK); if (skFmK) await unclaim(env, skFmK); if (okb === "quota_skip" || okb === "budget") blockedAny = true; } else if (kind === "goal") { await feedGoalMark(env, goalMid, goalSc, goalGt); if (postAgeMin > GOAL_LATE_SLA_MIN + 3) await guardLog(env, "goal_late_post", ar, [actor, "age_min=" + Math.round(postAgeMin)]); } continue; } // 2026-11-17 v78: release the shared KO key too; guard_block / dup_block / quota_skip: nothing went out; release the ev claim so a later retry can post. 2026-11-22: "budget" (subrequest limit) must ALSO hold the high-water mark — without it the next tick never re-fetches the item and the goal is swallowed (Bellingham 66').
        const mon = "count:" + new Date().toISOString().slice(0, 7);
        const n = parseInt((await env.STATE.get(mon)) || "0");
        const apk = "apcount:" + new Date().toISOString().slice(0, 7);
        const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && (n >= parseInt(env.MONTHLY_CAP || "480") || await zernioCapped(env)) && parseInt((await env.STATE.get(apk)) || "0") < 900)); // v91: AP fires on the Zernio DAILY cap too, not only the monthly cap
        if (useAP) {
          await env.STATE.delete("aptest");
          await env.STATE.put(apk, String(parseInt((await env.STATE.get(apk)) || "0") + 1), { expirationTtl: 3456000 });
          await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: ar.slice(0, 120) }), { expirationTtl: 604800 });
          let apRes = { accepted: false, postId: null }; try { apRes = await makeAccept(env, env.AP_WEBHOOK, { target_page: "Kahwa sports", text: ar, image_url: image }); } catch { apRes = { accepted: false, postId: null }; }
          if (!apRes.accepted) { await capUndo(env); if (evK) await unclaim(env, evK); await unclaimAll(env, evgK); if (skK) await unclaim(env, skK); if (skFmK) await unclaim(env, skFmK); await guardLog(env, "ap_failed_release", ar, [actor]); blockedAny = true; continue; } // 2026-11-17 v78: a failed overflow post must release every dedupe claim so the next tick can retry
          await guardLog(env, "ap_accepted_unverified", ar, [actor]); // ActivePieces took the payload (webhook 2xx only) — Facebook delivery NOT verified; the item is still consumed (no retry, to avoid a duplicate if AP did post). lastOk / success counters are NOT touched.
          if (kind === "goal") { await feedGoalMark(env, goalMid, goalSc, goalGt); if (postAgeMin > GOAL_LATE_SLA_MIN + 3) await guardLog(env, "goal_late_post", ar, [actor, "age_min=" + Math.round(postAgeMin)]); }
          continue;
        }
        if (n >= parseInt(env.MONTHLY_CAP || "480")) { await capUndo(env); if (evK) await unclaim(env, evK); await unclaimAll(env, evgK); if (skK) await unclaim(env, skK); if (skFmK) await unclaim(env, skFmK); await guardLog(env, "make_cap_release", ar, [actor]); blockedAny = true; continue; } // 2026-11-17 v78: a Make-cap block must release every dedupe claim so the next tick can retry — the Libya KO + Tunisia goal were poisoned here (claimed, never posted, swallowed for 6h)
        await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
        let mkRes = { accepted: false, postId: null }; try { mkRes = await makeAccept(env, env.MAKE_WEBHOOK, { message: ar, image, source: p.uri }); } catch { mkRes = { accepted: false, postId: null }; }
        if (!mkRes.accepted) { await env.STATE.put(mon, String(n), { expirationTtl: 3456000 }); await capUndo(env); if (evK) await unclaim(env, evK); await unclaimAll(env, evgK); if (skK) await unclaim(env, skK); if (skFmK) await unclaim(env, skFmK); await guardLog(env, "make_failed_release", ar, [actor]); blockedAny = true; continue; } // 2026-11-17 v78: a failed Make post refunds the monthly count and releases every dedupe claim so the next tick can retry
        await guardLog(env, "make_accepted_unverified", ar, [actor]); // Make took the payload (webhook 2xx only) — Facebook delivery NOT verified; the item is still consumed (no retry, to avoid a duplicate if Make did post). lastOk / success counters are NOT touched.
        if (kind === "goal") { await feedGoalMark(env, goalMid, goalSc, goalGt); if (postAgeMin > GOAL_LATE_SLA_MIN + 3) await guardLog(env, "goal_late_post", ar, [actor, "age_min=" + Math.round(postAgeMin)]); }
        if (storyable) STORY_AFTER.push({ kind, text: ar.split("\n")[0], card: image });
      }
      } catch (e) { // 2026-11-22 (Bellingham 66'): a throw between the evK claim and the publish orphaned the claim — release everything, hold the high-water mark, retry next tick. Never let a dying tick poison an event.
        try { await capUndo(env); if (evK) await unclaim(env, evK); await unclaimAll(env, evgK); if (skK) await unclaim(env, skK); if (skFmK) await unclaim(env, skFmK); await guardLog(env, "item_throw_release", ar, [actor, String(e).slice(0, 120)]); } catch {}
        blockedAny = true; continue;
      }
    }
    if (!dry && !blockedAny && items[0].indexedAt > last) await env.STATE.put(key, items[0].indexedAt); // 2026-11-17 v78: a tick with a failed/retried item leaves the high-water mark where it was, so the next tick re-fetches the batch (posted items skip via their ev keys; failed items retry)
  }
  for (const s of STORY_AFTER.splice(0)) { try { await postStory(env, { kind: s.kind, big: true }, s.text, s.card); } catch {} } // story plan: goals prio 1 (no spacing), FT prio 1, kickoff prio 3
  return out;
}
// ===== Official highlights & press conferences (YouTube RSS of official league channels) =====
const YT = [
  { ch: "UCTv-XvfzLX3i4IGWAm4sbmA", lg: "الدوري الإسباني" },
  { ch: "UCG5qGWdu8nIRZqJ_GgDwQ-w", lg: "الدوري الإنجليزي" },
  { ch: "UCBJeMCIeLQos7wacox4hmLQ", lg: "الدوري الإيطالي" },
  { ch: "UC6UL29enLNe4mqwTfAyeNuw", lg: "الدوري الألماني" },
  { ch: "UCQsH5XtIc9hONE1BQjucM0g", lg: "الدوري الفرنسي" },
  { ch: "UCyGa1YEx9ST66rYrJTGIKOw", lg: "يويفا" },
];
const YT_POP = ["real madrid","barcelona","barça","atletico","atlético","bayern","dortmund","juventus","inter","milan","napoli","roma","psg","paris","marseille","manchester","man city","man utd","liverpool","arsenal","chelsea","tottenham","spurs","newcastle"];
const ytNorm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(Fc|Cf|Ud|Sc|Ac|As|Rc|Cd|Ssc|Tsg|Vfb|Vfl|Psg|Ogc|Rcd|Afc)\b/g, (m) => m.toUpperCase());
function ytParseTeams(title) {
  for (const seg of title.split("|").map((x) => x.replace(/LIVE\s*🔴|🔴/g, "").trim())) {
    if (/[!?]/.test(seg)) continue;
    const m = seg.match(/^(.{3,40}?)\s*(?:(\d+)\s*-\s*(\d+)|\s-\s|-|\svs\.?\s)\s*(.{3,40})$/i);
    if (!m) continue;
    const a = m[1].trim(), b = m[4].trim();
    if (a.split(/\s+/).length > 4 || b.split(/\s+/).length > 4 || /\d/.test(a + b)) continue;
    return { a, b, hs: m[2], as: m[3] };
  }
  return null;
}
async function ytRun(env, dry = false) {
  const out = [];
  if (!dry && env.HIGHLIGHTS !== "true") return out; // user 2026-10-27 19:03: no YouTube highlight/press link shares at all
  for (const { ch, lg } of YT) {
    let xml = "";
    try { const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch}`, { headers: { "user-agent": "Mozilla/5.0" } }); if (!r.ok) continue; xml = await r.text(); } catch { continue; }
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => ({
      id: (m[1].match(/<yt:videoId>([^<]+)/) || [])[1],
      title: ((m[1].match(/<title>([^<]+)/) || [])[1] || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"'),
      link: (m[1].match(/<link rel="alternate" href="([^"]+)/) || [])[1] || "",
      pub: (m[1].match(/<published>([^<]+)/) || [])[1],
    })).filter((e) => e.id);
    const init = await env.STATE.get("ytinit:" + ch);
    if (!init && !dry) { for (const e of entries) await env.STATE.put("yt:" + e.id, "1", { expirationTtl: 1209600 }); await env.STATE.put("ytinit:" + ch, "1"); continue; }
    for (const e of entries.reverse()) {
      if (!e.link.includes("/watch")) continue; // skip shorts
      if (Date.now() - Date.parse(e.pub) > 3 * 3600 * 1000) continue; // fresh videos only (user rule 2026-10-26: nothing stale)
      if (!dry && (await env.STATE.get("yt:" + e.id))) continue;
      const hl = /(resumen|highlights|sintesi|résumé|\bresume\b)/i.test(e.title) && !/every|best|top \d|all goals|weekend/i.test(e.title);
      const press = /(rueda de prensa|press conference|conferenza stampa|conférence de presse|pressekonferenz)/i.test(e.title);
      if (!hl && !press) continue;
      const t = ytParseTeams(e.title); if (!t) continue;
      const n = ytNorm(t.a + " " + t.b);
      if (!YT_POP.some((k) => n.includes(k))) continue;
      const clean = (x) => titleCase(x).replace(/\b(FC|CF|SC|UD|SSC|AFC|CD|RC|AC)\b/g, "").replace(/\s+/g, " ").trim();
      const A = tr(clean(t.a)), B = tr(clean(t.b));
      const mk = "ytm:" + (hl ? "h:" : "p:") + ytNorm(clean(t.a) + "|" + clean(t.b)).replace(/[^a-z|]/g, "");
      if (await env.STATE.get(mk)) continue;
      const ht = (x) => `#[[${x}]]`;
      const tags = [ht(A), ht(B), ht(lg), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ");
      let msg = hl
        ? `🎥 ملخص وأهداف مباراة ${A} و${B}${t.hs !== undefined ? `\n\n🔸 ${A}: ${t.hs}\n🔸 ${B}: ${t.as}` : ""}\n\n📺 شاهد الملخص من القناة الرسمية لـ${lg} 👇\n${e.link}\n\n${tags}`
        : `🎙️ المؤتمر الصحفي بعد مباراة ${A} و${B}\n\n📺 شاهد التصريحات كاملة من القناة الرسمية لـ${lg} 👇\n${e.link}\n\n${tags}`;
      msg = tagify(await resolve(msg, env));
      if (isBanned(msg) || isBanned(e.title)) continue;
      out.push({ kind: hl ? "highlights" : "press", title: e.title, message: msg, link: e.link });
      if (dry) { await env.STATE.put(mk, "1"); continue; }
      await env.STATE.put(mk, "1", { expirationTtl: 86400 });
      await env.STATE.put("yt:" + e.id, "1", { expirationTtl: 1209600 });
      if (env.ENABLED2 === "true" && env.MAKE_WEBHOOK2) {
        if (await bufferPost(env, msg)) continue;
        const mon = "count2:" + new Date().toISOString().slice(0, 7);
        const c = parseInt((await env.STATE.get(mon)) || "0");
        if (c >= parseInt(env.MONTHLY_CAP2 || "450")) continue;
        await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
        await fetch(env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: e.link }) });
      }
    }
  }
  return out;
}

// ===== Daily quota gate (user rule 2026-10-27, critical): max 30 STORIES and max 30 REELS per rolling 24h on the Page,
// whatever tool publishes (Buffer, Make, Zernio, ...). KV q24:story / q24:reel = JSON list of ms timestamps, pruned >24h.
// Every publisher (this worker, work/kahwa_publish.py, any future provider) must reserve here BEFORE posting a story/reel.
// Reel quota full -> publish as normal video post. Story quota full -> skip silently (logged in KV qskip).
const QUOTA_MAX = 30, QUOTA_WIN = 86400000, QUOTA_KINDS = ["story", "reel"];
// Storage: Durable Object QuotaDO (single instance "page", strongly consistent + single-threaded, so parallel publishers
// can never both take slot 30). DO storage key "<prefix><kind>" = sorted list of ms timestamps, pruned >24h on every call.
// #27 (2026-11-06): every DO write is counted (wc:<UTC day>, flushed every 25 writes) for /dostats + the 70 % alert; reads that
// change nothing no longer write (status / sp_status used to re-put their key on every call).
function countStore(raw, o) {
  const day = () => new Date().toISOString().slice(0, 10);
  const add = async (n) => { const d = day(); if (o.day !== d) { o.day = d; o.n = (await raw.get("wc:" + d).catch(() => 0)) || 0; }
    o.n += n; if (o.n % 25 < n) { try { await raw.put("wc:" + d, o.n); } catch {} } };
  o.today = async () => { const d = day(); if (o.day !== d) { o.day = d; o.n = (await raw.get("wc:" + d).catch(() => 0)) || 0; } return o.n; };
  return new Proxy(raw, { get(t, k) { const v = t[k]; if (typeof v !== "function") return v;
    if (k === "put" || k === "delete") return async (...a) => { const r = await v.apply(t, a); const x = a[0];
      await add(Array.isArray(x) ? x.length : x && typeof x === "object" ? Object.keys(x).length : 1); return r; };
    return v.bind(t); } });
}
export class QuotaDO {
  constructor(state) { this.wc = { n: 0, day: "" }; this.st = countStore(state.storage, this.wc); }
  async fetch(req) {
    const b = await req.json(), key = (b.prefix || "q24:") + b.kind, max = b.max || QUOTA_MAX, now = Date.now();
    if (b.op === "wc") return Response.json({ ok: true, day: new Date().toISOString().slice(0, 10), writes: await this.wc.today() });
    if (String(b.op || "").startsWith("sp_")) return Response.json(await spHandle(this.st, b));
    if (String(b.op || "").startsWith("kc_")) return Response.json(await kcHandle(this.st, b)); // state store // story plan (same DO, own key sp:plan)
    const a0 = (await this.st.get(key)) || [];
    let a = a0.filter((t) => now - t < QUOTA_WIN && t <= now + 60000).sort((x, y) => x - y);
    const save = () => this.st.put(key, a);
    const res = (o) => Response.json({ kind: b.kind, max, count: a.length, left: Math.max(0, max - a.length), resetAt: a.length ? new Date(a[0] + QUOTA_WIN).toISOString() : null, last: a.length ? a[a.length - 1] : null, ...o });
    if (b.op === "reserve") {
      if (a.length >= max) return res({ ok: false });
      let ts = now; while (a.includes(ts)) ts++;
      a.push(ts); await save(); return res({ ok: true, ts });
    }
    if (b.op === "release") { const t = b.ts ? +b.ts : a[a.length - 1]; const i = a.indexOf(t); if (i >= 0) { a.splice(i, 1); await save(); } return res({ ok: i >= 0 }); }
    if (b.op === "clear") { const n = a.length; a = []; await this.st.delete(key); return res({ ok: true, cleared: n }); }
    if (b.op === "seed") { for (const t of b.list || []) if (typeof t === "number" && now - t < QUOTA_WIN && !a.includes(t)) a.push(t); a.sort((x, y) => x - y); await save(); return res({ ok: true }); }
    if (a.length !== a0.length) await save(); return res({ ok: true }); // status: write only when entries expired
  }
}
async function quotaDO(env, body) {
  KV_STATS.q++;
  const stub = env.QUOTA.get(env.QUOTA.idFromName("page"));
  const r = await stub.fetch("https://quota/", { method: "POST", body: JSON.stringify(body) });
  return r.json();
}
const quotaStatus = (env, kind, prefix = "q24:", max = QUOTA_MAX) => quotaDO(env, { op: "status", kind, prefix, max });
// fail-open (#27, owner design 2026-11-06 10:05): DO refused (daily free quota / outage) -> the same rolling 24 h counter in KV
// (STATE qfb:<prefix><kind>, a few writes per story/reel), publishing never stops; when the DO answers again the KV entries are
// seeded back into it (op seed) and the KV key is deleted.
async function quotaKV(env, op, kind, prefix, max, ts) {
  const k = "qfb:" + prefix + kind, now = Date.now();
  let a = []; try { a = JSON.parse((await env.STATE.get(k)) || "[]"); } catch {}
  a = a.filter((t) => now - t < QUOTA_WIN).sort((x, y) => x - y);
  const out = (o) => ({ kind, max, count: a.length, left: Math.max(0, max - a.length), fallback: "kv", ...o });
  if (op === "reserve") { if (a.length >= max) return out({ ok: false }); let t = now; while (a.includes(t)) t++; a.push(t);
    await env.STATE.put(k, JSON.stringify(a), { expirationTtl: 2 * 86400 }).catch(() => {}); return out({ ok: true, ts: t }); }
  if (op === "release") { const i = a.indexOf(+ts); if (i >= 0) { a.splice(i, 1); await env.STATE.put(k, JSON.stringify(a), { expirationTtl: 2 * 86400 }).catch(() => {}); } return out({ ok: i >= 0 }); }
  return out({ ok: true });
}
let QFB_SYNC_AT = 0;
async function quotaResync(env, kind, prefix) { // DO is back: move the KV fallback entries into it once
  if (Date.now() - QFB_SYNC_AT < 600e3) return; QFB_SYNC_AT = Date.now();
  const k = "qfb:" + prefix + kind; let a = null; try { a = JSON.parse((await env.STATE.get(k)) || "null"); } catch {}
  if (!a || !a.length) return;
  try { await quotaDO(env, { op: "seed", kind, prefix, list: a }); await env.STATE.delete(k); } catch {}
}
async function quotaReserve(env, kind, prefix = "q24:", max = QUOTA_MAX, note = "") {
  if (!QUOTA_KINDS.includes(kind)) return { ok: true, kind, count: 0, max, ungated: true };
  let r; try { r = await quotaDO(env, { op: "reserve", kind, prefix, max }); if (!r || typeof r.ok !== "boolean") throw new Error("bad DO answer"); await quotaResync(env, kind, prefix); }
  catch (e) { r = await quotaKV(env, "reserve", kind, prefix, max); }
  if (!r.ok) await env.STATE.put(prefix === "q24:" ? "qskip" : "qskip_test", JSON.stringify({ t: new Date().toISOString(), kind, count: r.count, note: String(note).slice(0, 80) }), { expirationTtl: 1209600 });
  return r;
}
const quotaRelease = async (env, kind, ts, prefix = "q24:") => { try { const r = await quotaDO(env, { op: "release", kind, ts, prefix }); if (r && r.ok) return r; } catch {}
  return quotaKV(env, "release", kind, prefix, QUOTA_MAX, ts); };
// Provider-agnostic gate: returns the Facebook type to actually use ("story"|"reel"|"post") or null = skip.
async function publishGate(env, fbType, note = "") {
  if (fbType !== "story" && fbType !== "reel") return { type: "post" };
  const r = await quotaReserve(env, fbType, "q24:", QUOTA_MAX, note);
  if (r.ok) return { type: fbType, ts: r.ts, count: r.count };
  return fbType === "reel" ? { type: "post", downgraded: true, count: r.count } : { type: null, skipped: true, count: r.count, resetAt: r.resetAt };
}
// ===== STORY PLAN (user rule 2026-10-27 17:30, replaces "story after every post") =====
// ONE central gate for every Facebook story (worker paths, /storyplan API for sandbox/Hark scripts). Day = Africa/Algiers (UTC+1, no DST).
// Budget: 12 stories/day normal day, 15 on big-match days (any TOP match that day). Spacing >= 20 min between stories, except live TOP goals.
// Priority: 1 TOP live goals / FT results > 2 big news (Ballon d'Or, cup qualified/champion) > 3 TOP lineups/kickoff > 4 tables/scorers/brackets > 5 others (never).
// Peak 19:00-23:30 Algiers: outside peak, prio 3/4 may only use the budget minus a peak reserve (3 normal / 6 big day).
// Same card never twice (key, 72 h). Spacing-blocked prio 1-4 items wait in a small queue (expiry per prio), drained by the minute cron.
// The 30 stories / rolling 24 h quota (publishGate) stays the hard ceiling AFTER this gate.
// State lives in the QuotaDO Durable Object (strongly consistent, atomic) under "sp:plan" — KV read-modify-write lost updates (see quota gate notes).
const SP = { normal: 12, big: 15, gap: 20 * 60000, keyTtl: 72 * 3600000, peakFrom: 19 * 60, peakTo: 23 * 60 + 30, reserveN: 3, reserveB: 6, qMax: 12 };
const SP_PRIO = { spotlight: 3, album: 4, goal: 1, ft: 1, bdor: 2, champion: 2, qualified: 2, cxqual: 2, news: 2, lineup: 3, ko: 3, table2: 4, scorers: 4, bracket: 4, cxgroup: 4, cxround: 4, standings: 4 };
const SP_QEXP = { 1: 45 * 60000, 2: 3 * 3600000, 3: 60 * 60000, 4: 3 * 3600000 };
const dzNow = (now) => new Date(now + 3600000); // Algiers wall clock as a UTC date
const spDay = (now) => dzNow(now).toISOString().slice(0, 10);
const spMin = (now) => { const d = dzNow(now); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
function spFresh(st, now) {
  st = st || {};
  const day = spDay(now);
  if (st.day !== day) { st.day = day; st.n = 0; st.big = false; st.log = []; }
  st.keys = Object.fromEntries(Object.entries(st.keys || {}).filter(([, t]) => now - t < SP.keyTtl));
  st.q = (st.q || []).filter((x) => x.exp > now && spDay(x.t) === day);
  st.log = st.log || []; st.n = st.n || 0; st.last = st.last || 0;
  return st;
}
// pure decision (exported for tests): returns {ok, why}
function spDecide(st, b, now) {
  const prio = +b.prio || SP_PRIO[b.kind] || 5;
  if (prio >= 5) return { ok: false, why: "low_priority", prio };
  if (b.key && st.keys[b.key]) return { ok: false, why: "duplicate", prio };
  if (b.big) st.big = true;
  const cap = st.big ? SP.big : SP.normal, m = spMin(now), peak = m >= SP.peakFrom && m < SP.peakTo;
  if (st.n >= cap) return { ok: false, why: "day_cap", prio, cap };
  let lim = cap;
  if (prio === 3) lim = cap - 1; if (prio === 4) lim = cap - 2; // keep the last slots for goals/results/big news
  if (!peak && prio >= 3) lim = Math.min(lim, cap - (st.big ? SP.reserveB : SP.reserveN));
  if (st.n >= lim) return { ok: false, why: peak ? "prio_budget" : "peak_reserve", prio, cap, lim };
  const liveGoal = b.kind === "goal" && prio === 1;
  if (!liveGoal && st.last && now - st.last < SP.gap) return { ok: false, why: "spacing", prio, wait: SP.gap - (now - st.last) };
  return { ok: true, prio, cap, n: st.n + 1 };
}
function spTake(st, b, now) { st.n++; st.last = now; if (b.key) st.keys[b.key] = now; st.log.push({ t: now, k: b.kind, p: +b.prio || SP_PRIO[b.kind] || 5 }); if (st.log.length > 40) st.log.shift(); }
async function spHandle(storage, b) {
  const now = b.now || Date.now();
  let st = spFresh(await storage.get("sp:plan"), now);
  const save = () => storage.put("sp:plan", st);
  const stat = () => ({ day: st.day, n: st.n, cap: st.big ? SP.big : SP.normal, big: st.big, last: st.last ? new Date(st.last).toISOString() : null, queue: st.q.map((x) => ({ kind: x.kind, prio: x.prio, exp: new Date(x.exp).toISOString() })), log: st.log.slice(-15) });
  if (b.op === "sp_status") { const raw0 = await storage.get("sp:plan"); if (JSON.stringify(raw0) !== JSON.stringify(st)) await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_big") { st.big = true; await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_reset") { st = spFresh({}, now); if (b.keys === false) {} await storage.delete("sp:plan"); return { ok: true }; }
  if (b.op === "sp_release") { if (st.n > 0) st.n--; if (b.key && b.dropKey) delete st.keys[b.key]; st.log.push({ t: now, k: "release", p: 0 }); await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_check") {
    const d = spDecide(st, b, now);
    if (d.ok) { spTake(st, b, now); await save(); return { ...d, ...stat() }; }
    if (d.why === "spacing" && d.prio <= 4 && !b.noqueue && b.item && !st.q.some((x) => x.key && x.key === b.key)) { // wait for the 20-min gap instead of losing it
      const exp = Math.min(now + SP_QEXP[d.prio], b.until ? +b.until : Infinity);
      if (exp > now + d.wait) { st.q.push({ t: now, exp, prio: d.prio, kind: b.kind, key: b.key || "", big: !!b.big, item: b.item }); st.q.sort((x, y) => x.prio - y.prio || x.t - y.t); st.q = st.q.slice(0, SP.qMax); d.queued = true; }
    }
    await save(); return { ...d, ...stat() };
  }
  if (b.op === "sp_next") { // drain: first queued item allowed now is reserved and returned
    for (let i = 0; i < st.q.length; i++) {
      const x = st.q[i], d = spDecide(st, x, now);
      if (d.ok) { st.q.splice(i, 1); spTake(st, x, now); await save(); return { ok: true, item: x.item, kind: x.kind, prio: x.prio, key: x.key }; }
      if (d.why !== "spacing") { st.q.splice(i, 1); i--; } // no longer possible today (cap/duplicate/budget) -> drop
    }
    await save(); return { ok: false, queued: st.q.length };
  }
  return { ok: false, why: "op?" };
}
// story plan fail-open (#27): DO refused -> a minimal KV plan (daily cap SP.normal/SP.big + 20-min gap); no queue while degraded
async function spDO(env, body) {
  try { const r = await quotaDO(env, body); if (r && typeof r === "object" && ("ok" in r)) return r; throw new Error("bad DO answer"); }
  catch (e) { return spKV(env, body); }
}
async function spKV(env, b) {
  const now = Date.now(), k = "spfb:" + spDay(now); let st = {}; try { st = JSON.parse((await env.STATE.get(k)) || "{}"); } catch {}
  st.n = st.n || 0; st.last = st.last || 0; st.keys = st.keys || {};
  const cap = b.big || st.big ? SP.big : SP.normal, put = () => env.STATE.put(k, JSON.stringify(st), { expirationTtl: 2 * 86400 }).catch(() => {});
  if (b.op === "sp_check") {
    if (b.key && st.keys[b.key]) return { ok: false, why: "duplicate", fallback: "kv" };
    if (st.n >= cap) return { ok: false, why: "cap", fallback: "kv" };
    if (now - st.last < SP.gap) return { ok: false, why: "spacing", wait: SP.gap - (now - st.last), fallback: "kv" };
    st.n++; st.last = now; if (b.key) st.keys[b.key] = now; if (b.big) st.big = true; await put(); return { ok: true, fallback: "kv" };
  }
  if (b.op === "sp_release") { if (st.n > 0) st.n--; if (b.key && b.dropKey) delete st.keys[b.key]; await put(); return { ok: true, fallback: "kv" }; }
  if (b.op === "sp_big") { st.big = true; await put(); return { ok: true, fallback: "kv" }; }
  return { ok: false, why: "degraded", fallback: "kv" };
}
// Every story goes through here. sp = {kind, prio?, key?, until?, big?}; card = feed image (converted to 9:16 lazily), story = ready 9:16 url.
let SP_TOKEN = 0;
async function postStory(env, sp, text, card = "", story = "") {
  if (env.STORY_PLAN === "false") return { ok: false, why: "story_plan_off" };
  const key = sp.key || (story || card ? "c" + t2hash(story || card) : "");
  const item = { text: String(text || "").slice(0, 300), card, story };
  const r = await spDO(env, { op: "sp_check", kind: sp.kind, prio: sp.prio, key, until: sp.until, big: sp.big, item, noqueue: sp.noqueue });
  if (!r.ok) { await env.STATE.put("splast", JSON.stringify({ t: new Date().toISOString(), kind: sp.kind, why: r.why, queued: !!r.queued }), { expirationTtl: 604800 }).catch(() => {}); return r; }
  return storyPublish(env, sp.kind, key, item);
}
async function storyPublish(env, kind, key, item) {
  let story = item.story || (item.card ? await cxStoryOf(item.card) : "");
  if (!story) { await spDO(env, { op: "sp_release", key, dropKey: true }); return { ok: false, why: "no_story_image" }; }
  SP_TOKEN++; const tok = SP_TOKEN;
  let res = false; try { res = await bufferPost(env, tgRetag(item.text, "story"), story, "", "story", { planned: tok }); } catch { res = false; }
  if (res !== true) await spDO(env, { op: "sp_release", key, dropKey: res === false }); // not published -> give the day slot back (quota_skip keeps the card marked)
  return { ok: res === true, via: LAST_VIA, res };
}
async function storyDrain(env) { // minute cron: publish at most one queued story whose spacing is now satisfied
  if (env.STORY_PLAN === "false") return null;
  const r = await spDO(env, { op: "sp_next" });
  if (!r.ok || !r.item) return r;
  return storyPublish(env, r.kind, r.key, r.item);
}
const spBig = (env) => spDO(env, { op: "sp_big" }).catch(() => null);

// ===== FT card scorer portrait (user rule 2026-10-27 17:30) =====
// Photo library built offline (work/ft-portrait/build_lib.py): Wikimedia Commons only, CC0/PD preferred else CC BY/BY-SA, face to camera,
// sharp (Laplacian), bright, never upscaled (crop >= 600 px short side), uploaded to Cloudinary kahwa_br/pp_*; KV "pp:lib" = {playerKey: {id, cr, t:[teams]}}.
// No acceptable photo -> card stays as before (no portrait). Credit: small Arabic on-screen line «تصوير: الاسم / ويكيميديا» (never in captions).
let PP_LIB = null;
function playerPk(s) { // canonical dictionary key of a scorer name as the bots write it ("K. Mbappé", "Kylian Mbappé")
  s = (s || "").trim(); if (!s) return null;
  const pk = playerKey(s); if (PLAYERS_N[pk]) return pk;
  const m = s.match(/^((?:[A-Z][a-z]?\.\s*)+)(.+)$/);
  const sur = playerKey(m ? m[2] : s).split(" ").pop(), ini = m ? nmBase(m[1])[0] : null;
  const u = [...new Set((SURN[sur] || []).filter((x) => !ini || x.i === ini).map((x) => x.full))];
  return u.length === 1 && (ini || pk.split(" ").length === 1) ? u[0] : null;
}
const goalMin = (m) => String(m).split("+").reduce((a, x) => a + (+x || 0), 0);
// 2026-11-25 (Leipzig Nusa 90+4' rendered "90"): FotMob stoppage minute as a string — timeStr ("90 + 4") wins, else time + overloadTime, never bare time when overloadTime > 0.
const fmMinStr = (g) => { const ts = String(g.timeStr ?? "").replace(/\s+/g, ""); if (ts) return ts; const t = +g.time || 0, o = +g.overloadTime || 0; return o > 0 ? t + "+" + o : String(g.time ?? "?"); };
const fmEventTime = (g) => (+g.time || 0) + (+g.overloadTime || 0);
// star of the match: unique top scorer with >= 2 goals, else the winning-goal scorer; draws without a brace -> none
function ftStar(goals, sc) {
  if (!goals || !sc) return null;
  const tm = (g) => g.team.replace(/\s*\(.*?\)/g, "").trim();
  const real = goals.filter((g) => !g.og);
  const cnt = {}; for (const g of real) { const k = g.p + "@@" + tm(g); cnt[k] = (cnt[k] || 0) + 1; }
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
  if (top.length && top[0][1] >= 2 && (top.length === 1 || top[1][1] < top[0][1])) { const [p, team] = top[0][0].split("@@"); return { p, team, n: top[0][1], why: top[0][1] >= 4 ? "سوبر هاتريك" : top[0][1] === 3 ? "هاتريك" : "ثنائية" }; }
  const hs = +sc.hs, as = +sc.as; if (hs === as) return null;
  const wT = hs > as ? sc.home : sc.away, lose = Math.min(hs, as);
  const wg = goals.slice().sort((a, b) => goalMin(a.min) - goalMin(b.min)).filter((g) => tm(g) === wT); // own goals "for" the winner count too
  const g = wg[lose]; if (!g || g.og) return null; // winning goal = winner's goal number (loser score + 1)
  return { p: g.p, team: wT, n: 1, why: "صاحب هدف الفوز" };
}
async function portraitFor(env, st) {
  if (env.FT_PORTRAIT === "false") return null;
  const pk = playerPk(st.p); if (!pk) return null;
  if (!PP_LIB) { try { PP_LIB = JSON.parse((await env.STATE.get("pp:lib")) || "{}"); } catch { PP_LIB = {}; } }
  const e = PP_LIB[pk]; if (!e || !e.id) return null;
  const want = teamLookup(st.team.replace(/\s*\(.*?\)/g, "").trim()); // the scorer's team must be one of the library player's teams (no namesakes)
  if (!want || !(e.t || []).some((t) => teamLookup(t) === want)) return null;
  return { id: e.id, cr: e.cr || "", name: playerLookup(st.p) || "", why: st.why };
}
// TV-style portrait: soft yellow glow, circular photo with a yellow ring, label plate, tiny Arabic credit (photo pre-cropped on the face offline)
function ppLayers(pp) {
  const L = [], P = (s) => s.replace(/\//g, ":");
  const tl = (txt, size, col, extra = "") => `l_text:Cairo@google_${size}_700${extra}:${cenc(guardText(txt, true).text)},co_rgb:${col}`;
  L.push(`l_kahwa_br:t2_px/c_scale,w_400,h_400/e_colorize:100,co_rgb:FFD21F/r_max/e_blur:1200/o_75/fl_layer_apply,g_north,y_42`);
  L.push(`l_kahwa_br:t2_px/c_scale,w_352,h_352/e_colorize:100,co_rgb:FFD21F/r_max/fl_layer_apply,g_north,y_66`);
  L.push(`l_${P(pp.id)}/c_fill,w_336,h_336,g_face/r_max/fl_layer_apply,g_north,y_74`);
  const lab = pp.why && pp.name ? `${pp.why}: ${pp.name}` : pp.name || pp.why || "";
  if (lab) {
    const fs = Math.max(26, Math.min(36, Math.floor(560 / (0.55 * Math.max(1, [...lab].length)))));
    const w = Math.min(700, Math.round([...lab].length * fs * 0.56 + 60));
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_${fs + 22}/e_colorize:100,co_rgb:0A0F1E/o_92/fl_layer_apply,g_north,y_${426}`);
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_4/e_colorize:100,co_rgb:FFD21F/fl_layer_apply,g_north,y_${426 + fs + 22}`);
    L.push(`${tl(lab, fs, "FFD21F")}/fl_layer_apply,g_north,y_${426 + 6}`);
  }
  if (pp.cr) L.push(`${tl(pp.cr, 17, "C9CED8")}/fl_layer_apply,g_north_east,x_40,y_44`); // top-right corner: never collides with the scorers list
  return L;
}
function getLastSc() { return LAST_SC; } // tests/samples

// ===== STATE STORE (2026-10-27 18:15, Cloudflare mail: account at 50% of the FREE KV daily limit — writes 1000/day were the cap) =====
// Cause: KV used as an HTTP cache + locks (sb:/t2sb:/cup:/cxst:/cxwk:/cxact ESPN/Wikipedia caches re-written on every TTL expiry, t2lock/cxlock
// written AND deleted every 15 min, counters/logs on every post) = ~15 writes/hour even at night (~360/day) + ~150-250 on match days.
// Fix: env.STATE is wrapped per invocation. Every key except the few shared with outside tools now lives in the QuotaDO Durable Object
// (SQLite, free 100k rows written/day, strongly consistent). Old KV values are still honoured: a DO miss falls back to KV once and is copied
// into the DO (migrate-on-read); deletes leave a DO tombstone so a legacy KV value can never resurrect. Pure caches/locks never touch KV.
// KV keeps only: skip flags set by the watchdog / sandbox (bskip zskip wskip sskip hskip), Make monthly counters read by kahwa_publish.py
// (count:/count2:/apcount:), force_pub/force_log (set by hand), pp:lib (portrait library, 1 read per isolate), bul: (bulletin dedupe).
// Fail-open: a KV error (429 / daily limit) never throws — reads return null (skip flags off, counters 0), writes are dropped; dedupe marks are
// in the DO, so a KV outage can't cause a double post. If the DO itself fails the store falls back to KV for the rest of the invocation.
const KV_ONLY = /^(bskip|zskip|wskip|sskip|hskip|count2?:|apcount:|aptest|aplast|force_pub|force_log:|pp:lib|bul:|wd:)/;
const NO_FALLBACK = /^(sb:|t2sb:|cup:|cxst:|cxwk:|cxact|t2lock|cxlock|tsdb429|t2chk:|splast|spbypass|qskip)/;
const KC_MIGRATE_TTL = 400 * 86400; // copy of a legacy KV value (unknown TTL): long is safe for dedupe marks
// ===== KV GUARD v2 (2026-10-28 01:30, user «مصيري جدا»: the KV free limit must never be approached again and posting must never depend on KV) =====
// Measured (GraphQL): before the 27 Oct 18:13 store fix namespace kahwa-goalbot-state ran ~25k reads + ~550 writes/day (55 % of 1k writes);
// after it ~1.5k reads + ~40 writes/day. This layer adds, on top of the DO store (wrapState below):
//  * isolate read cache for read-mostly flags (skip flags, pp:lib): 60 s normally, 15 min when throttled;
//  * mirror of shared keys (Make counters count:/count2:/apcount:, bul: bulletin dedupe, force_pub) into the DO as kvm:<key>, so they stay readable
//    when KV refuses (429 / daily limit) -> no duplicate bulletin, Make counter keeps counting;
//  * throttle levels kept per UTC day in the QuotaDO record kvc:<date> (resets with the KV quota at 00:00 UTC):
//      0 normal · 1 (any KV op type >= 70 % of the free cap, own count + watchdog report + gateway reserve): non-critical KV writes dropped,
//      flags cached 15 min, no list() · 2 (>= 90 %, or KV answered 429/limit): KV not touched at all for the rest of the day, DO mirror only;
//  * KV list() never reaches KV (no caller needs it; free cap 1k/day);
//  * DO request counter (q) so the watchdog also sees the Durable Object free limit (100k requests/day).
// Watchdog: POST /kvthr {src:"wd", ops:{r,w,d,l}} reports its own KV ops; GET /health.kvUsage = {r,w,d,l,err,q,ext,tot,pct,lvl,why}.
// Switches: KV_GUARD=false -> no cache/mirror/throttle (store fix of 27 Oct unchanged). STORE_DO=false -> plain KV (old behaviour).
const KV_CACHE_RE = /^(bskip|zskip|wskip|sskip|hskip|pp:lib|aptest|aplast)/; // read-mostly; set by the watchdog / by hand
const KV_NONCRIT_W = /^(force_log:|aptest|aplast)/; // diagnostics only: dropped at level >= 1
const KV_MIRROR_RE = /^(count2?:|apcount:|bul:|force_pub)/; // shared with outside tools AND needed by goalbot itself
const KV_LIMITS = { r: 100000, w: 1000, d: 1000, l: 1000, q: 100000 }; // Workers free plan, per UTC day (q = DO requests)
const KV_GW_RESERVE = { r: 2000, w: 150, d: 20, l: 20 }; // kahwa-bulletin-gw (own KV namespace, not self-counted): measured max 27 Oct 481 r / 30 w -> 4x margin
const KV_THR = [70, 90]; // % -> level 1, level 2
let KV_STATS = { r: 0, w: 0, d: 0, l: 0, err: 0, q: 0, lastErr: "" };
let KV_LVL = 0, KV_LVL_AT = 0, KV_LVL_DAY = "";
// ===== DO RADICAL (2026-11-19): publishing must NEVER stop on DO quota =====
// DO usage signal (cached kc_stats pct.q, module-level so it survives across
// invocations in one isolate): 0 <70%, 1 >=70%, 2 >=90% or DO unreachable.
// Refreshed by lvl()/kvFlush (never fetched by doLvl() itself — the signal must
// never cost a DO call to read). Latched to 100 on DO failure (lvl()).
let DO_Q_PCT = 0, DO_Q_AT = 0;
function doLvl() { if (DO_Q_PCT >= 90) return 2; if (DO_Q_PCT >= 70) return 1; return 0; }
// Durable KV-write budget: the per-isolate KVB_SOFT/HARD cap does NOT bound the
// account total when isolates rotate (5 isolates x 300 = 1500 > the 1000/day
// free cap). KVB_G reserves slices of a durable counter (kvbw:<date>) in raw KV:
// the account total can never pass KVB_G_CAP (700) + the gateway reserve (150)
// + worst-case reservation overshoot (~100) = ~950 < 1000. Soft cap 650: above
// it only KVB_CRIT (dedupe marks/counters) writes.
const KVB_G_CAP = 700, KVB_G_SLICE = 25, KVB_G_SOFT = 650;
let KVB_G = { day: "", n: -1, slice: 0 };
const KVRC = new Map(); // isolate cache: key -> {v, t}
function kvCacheClear() { KVRC.clear(); KV_LVL = 0; KV_LVL_AT = 0; KV_LVL_DAY = ""; }
const isLimitErr = (s) => /limit exceeded|exceeded for the day|daily limit|over (the )?limit/i.test(String(s || "")); // the free-plan daily cap message ("KV put() limit exceeded for the day."); a plain 429 (per-key 1 write/s) is NOT a cap hit
// ===== KV BUDGET v3 (2026-10-28 KV root-cause audit; see work/kv-fix/ROOT_CAUSE.md) =====
// DO-down mode used to send every key to raw KV (busy-day simulation: 2,230 writes/day = 223 % of the free cap). Now, while the DO is unreachable:
// caches/locks + logs live in isolate memory, last:<actor> reaches KV at most every 10 min, and raw KV writes are budgeted per isolate per UTC day.
const KVB_MEM = /^(rev:|guard:|[bzwsh](?:ok|err)$|fp:shadow|crestt:|crestl:|tsdb:|t2form:|force_log:)/; // logs/diagnostics/caches: memory only when the DO is down
const KVB_RATE = /^last:/; // per-bot newest-post mark: memory + KV at most every KVB_RATE_MS
const KVB_RATE_MS = 600e3, KVB_SOFT = 200, KVB_HARD = 300; // per isolate per UTC day (free cap 1000 writes+1000 deletes per account)
const KVB_CRIT = /^(last:|pday:|q:|yt:|lu:|luk:|ev:|pub:|bul:|count2?:|apcount:|cx[gfrq]|t2(?:hist|snap|pend|seen|day)|alb|sp)/; // dedupe marks/counters: allowed up to KVB_HARD
const DMEM = new Map(); // key -> {v, x (expiry ms, 0 none), down (written while the DO was down)}
let KVB = { day: "", w: 0, rl: new Map() };
function kvbDay() { const d = new Date().toISOString().slice(0, 10); if (KVB.day !== d) KVB = { day: d, w: 0, rl: new Map() }; return KVB; }
async function kvbReserve(raw, n) { // reserve n KV writes from the durable daily counter (raw KV key kvbw:<date>); returns the number actually reserved (0..n). The counter write itself is 1 of the n. Races between isolates can overshoot by at most one slice per isolate — bounded by the cap margin above.
  const d = new Date().toISOString().slice(0, 10), k = "kvbw:" + d;
  let cur = 0; try { cur = parseInt((await raw.get(k)) || "0") || 0; } catch {}
  const allow = Math.max(0, Math.min(n, KVB_G_CAP - cur));
  if (!allow) { KVB_G = { day: d, n: cur, slice: 0 }; return 0; }
  try { await raw.put(k, String(cur + allow), { expirationTtl: 172800 }); } catch { return 0; } // counter write failed (KV down): reserve nothing — the fail-open claim still publishes via memory
  KVB_G = { day: d, n: cur + allow, slice: allow };
  return allow;
}
async function kvbAllow(env, k) { // durable global KV-write budget (DO RADICAL 2026-11-19): per-isolate counters first (fast path), then a slice from the durable counter. Non-critical writes stop at KVB_G_SOFT, everything stops at KVB_G_CAP. Async — every call site awaits it.
  const b = kvbDay();
  if (b.w >= KVB_HARD) return false;
  if (b.w >= KVB_SOFT && !KVB_CRIT.test(k)) return false;
  const d = new Date().toISOString().slice(0, 10);
  if (KVB_G.day !== d) KVB_G = { day: d, n: -1, slice: 0 };
  if (KVB_G.slice <= 0) {
    if (KVB_G.n >= 0 && KVB_G.n >= (KVB_CRIT.test(k) ? KVB_G_CAP : KVB_G_SOFT)) return false;
    const raw = (env && env.STATE && env.STATE.raw) || (env && env.STATE);
    if (!raw) return false;
    const got = await kvbReserve(raw, KVB_G_SLICE);
    if (!got) return false;
    if (!KVB_CRIT.test(k) && KVB_G.n > KVB_G_SOFT) return false; // reservation crossed the soft cap: non-critical gets nothing from it
  }
  KVB_G.slice--; b.w++; return true;
}
function dmemGet(k) { const e = DMEM.get(k); if (!e) return undefined; if (e.x && e.x < Date.now()) { DMEM.delete(k); return undefined; } return e.v; }
function dmemSet(k, v, ttl, down = true) { if (DMEM.size > 4000) DMEM.clear(); DMEM.set(k, { v, x: ttl ? Date.now() + ttl * 1000 : 0, down }); }
function kvbReset() { DMEM.clear(); KVB = { day: "", w: 0, rl: new Map() }; KVB_G = { day: "", n: -1, slice: 0 }; }
// ===== /KV BUDGET v3 =====
function wrapState(env) {
  REACH_ON = !(env && env.REACH_GUARD === "false");
  const kv = env.STATE;
  if (!kv || kv.__wrapped || !env.QUOTA || env.STORE_DO === "false") return env;
  const guard = env.KV_GUARD !== "false", kvb = env.KV_BUDGET !== "false";
  const memo = new Map(); // invocation-scoped read-your-writes cache (never shared across invocations)
  const putBatch = new Map(); // batched DO-mirror puts (kc_mput), flushed by kvFlush; per-tick state claims only — kc_claim is NEVER batched
  let doDown = false;
  const day = () => new Date().toISOString().slice(0, 10);
  const DO = async (b) => { // DO RADICAL (2026-11-19): at level 2 (>=90% of the DO quota, or unreachable) fail fast for non-essential ops — only kc_stats and kc_claim(s) reach the DO; everything else runs on KV/memory instead of burning the last 10%
    if (doLvl() >= 2 && b.op !== "kc_stats" && b.op !== "kc_claim" && b.op !== "kc_claims") throw new Error("do shed");
    const r = await quotaDO(env, b); if (!r || r.ok === undefined) throw new Error("do"); return r; };
  async function lvl() { // today's throttle level (DO), refreshed every 5 min per isolate
    if (!guard) return 0;
    const d = day(); if (KV_LVL_DAY !== d) { KV_LVL = 0; KV_LVL_AT = 0; KV_LVL_DAY = d; }
    if (Date.now() - KV_LVL_AT > 300e3 && !doDown) { KV_LVL_AT = Date.now(); try { const s = await DO({ op: "kc_stats" }); KV_LVL = Math.max(KV_LVL, +s.lvl || 0); if (s && s.pct && typeof s.pct.q === "number") { DO_Q_PCT = s.pct.q; DO_Q_AT = Date.now(); } } catch { doDown = true; DO_Q_PCT = 100; DO_Q_AT = Date.now(); } } // DO RADICAL: the lvl() refresh also captures pct.q (the DO-usage signal, no extra call); a failed DO latches the signal to 100 so shedding engages immediately
    return KV_LVL;
  }
  const kvErr = (e) => { KV_STATS.err++; KV_STATS.lastErr = String(e && e.message || e).slice(0, 120); if (guard && isLimitErr(KV_STATS.lastErr)) { KV_LVL = 2; KV_LVL_DAY = day(); KV_LVL_AT = Date.now(); } };
  const mirrorGet = async (k) => { if (doDown) return null; try { const m = (await DO({ op: "kc_mget", keys: ["kvm:" + k] })).m || {}; const e = m["kvm:" + k]; return e && !e.tomb ? e.v : null; } catch { doDown = true; return null; } };
  const ttlOf = (o = {}) => (o.expiration ? Math.max(60, o.expiration - Math.floor(Date.now() / 1000)) : o.expirationTtl || 0);
  const kvGet = async (k) => {
    if (guard && KV_CACHE_RE.test(k)) { const c = KVRC.get(k); const L = await lvl(); if (c && Date.now() - c.t < (L >= 1 ? 900e3 : 60e3)) return c.v; if (L >= 2) return c ? c.v : null; }
    const L = await lvl();
    if (L >= 2) return guard && KV_MIRROR_RE.test(k) ? mirrorGet(k) : (KVRC.get(k) || {}).v ?? null;
    KV_STATS.r++;
    try { const v = await kv.get(k); if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v, t: Date.now() }); return v; }
    catch (e) { kvErr(e); return guard && KV_MIRROR_RE.test(k) ? mirrorGet(k) : (KVRC.get(k) || {}).v ?? null; }
  };
  const kvPut = async (k, v, o) => {
    if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v, t: Date.now() });
    if (guard && KV_MIRROR_RE.test(k) && !doDown && doLvl() < 1) { try { await DO({ op: "kc_put", k: "kvm:" + k, v, ttl: ttlOf(o) || 40 * 86400 }); } catch { doDown = true; } } // DO RADICAL: mirror writes shed at >=70% of the DO quota (the DO is the truth; the mirror is only a level-2 fallback)
    const L = await lvl();
    if (L >= 2 || (L >= 1 && KV_NONCRIT_W.test(k))) return; // throttled: the DO mirror (if any) holds it
    if (kvb && !(await kvbAllow(env, k))) return; // durable daily KV budget (async)
    KV_STATS.w++; try { await kv.put(k, v, o); } catch (e) { kvErr(e); }
  };
  const kvDel = async (k) => {
    if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v: null, t: Date.now() });
    if (guard && KV_MIRROR_RE.test(k) && !doDown && doLvl() < 1) { try { await DO({ op: "kc_del", k: "kvm:" + k }); } catch { doDown = true; } } // DO RADICAL: mirror deletes shed at >=70% (see kvPut)
    if ((await lvl()) >= 2) return;
    if (kvb && !(await kvbAllow(env, k))) return;
    KV_STATS.d++; try { await kv.delete(k); } catch (e) { kvErr(e); }
  };
  const parse = (v, t) => (v == null ? null : t === "json" || (t && t.type === "json") ? JSON.parse(v) : v);
  async function fill(keys) { // DO first, then legacy KV (+ copy into the DO)
    const todo = keys.filter((k) => !memo.has(k));
    if (!todo.length) return;
    const kvKeys = todo.filter((k) => KV_ONLY.test(k)), doKeys = todo.filter((k) => !KV_ONLY.test(k));
    for (const k of kvKeys) memo.set(k, await kvGet(k));
    if (!doKeys.length) return;
    let got = null;
    if (!doDown) { try { got = {}; for (let i = 0; i < doKeys.length; i += 128) { const m = (await DO({ op: "kc_mget", keys: doKeys.slice(i, i + 128) })).m || {}; Object.assign(got, m); } } catch { doDown = true; got = null; } } // DO-quota batching (2026-11-19): chunk ≤128 — the handler silently drops keys past 128, and an unchunked prefetch >128 keys used to fall through to one legacy KV read + one kc_put migrate PER key
    for (const k of doKeys) {
      if (kvb && !got) { const mv = dmemGet(k); if (mv !== undefined) { memo.set(k, mv); continue; } if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) { memo.set(k, null); continue; } }
      if (kvb && got && KVB_RATE.test(k)) { const de = DMEM.get(k); if (de && de.down) { const dv = got[k] && got[k].v; DMEM.delete(k);
        if (de.v != null && (dv == null || String(de.v) > String(dv))) { memo.set(k, de.v); try { await DO({ op: "kc_put", k, v: de.v, ttl: 0 }); } catch { doDown = true; } continue; } } }
      const e = got ? got[k] : undefined;
      if (e && e.tomb) { memo.set(k, null); continue; }
      if (e && e.v != null) { memo.set(k, e.v); continue; }
      if (NO_FALLBACK.test(k) && got) { memo.set(k, null); continue; }
      if (got && guard && (await lvl()) >= 1) { memo.set(k, null); continue; } // throttled: no legacy migrate-on-read (DO is the truth since 27 Oct)
      KV_STATS.r++; let v = null; try { v = await kv.get(k); } catch (er) { kvErr(er); }
      memo.set(k, v); if (kvb && !got && v != null) dmemSet(k, v, 300, false); // DO down: remember the legacy read for 5 min
      if (v != null && got && !doDown) { try { await DO({ op: "kc_put", k, v, ttl: KC_MIGRATE_TTL }); } catch { doDown = true; } }
    }
  }
  const S = {
    __wrapped: true, raw: kv,
    async get(k, t) { await fill([k]); return parse(memo.get(k), t); },
    async prefetch(keys) { try { await fill(keys); } catch {} },
    async put(k, v, o = {}) {
      v = String(v); memo.set(k, v); putBatch.delete(k); // an immediate put supersedes any queued batch for this key (no stale write at flush)
      if (KV_ONLY.test(k)) return kvPut(k, v, o);
      if (!doDown) { try { await DO({ op: "kc_put", k, v, ttl: ttlOf(o) }); return; } catch { doDown = true; } }
      if (kvb) { // KV budget v3: DO unreachable
        if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) return dmemSet(k, v, ttlOf(o));
        dmemSet(k, v, ttlOf(o));
        if (KVB_RATE.test(k)) { const b = kvbDay(), t = b.rl.get(k) || 0; if (Date.now() - t < KVB_RATE_MS) return; b.rl.set(k, Date.now()); }
        if (!(await kvbAllow(env, k))) return;
      }
      if ((await lvl()) >= 2) return; KV_STATS.w++; try { await kv.put(k, v, o); } catch (e) { kvErr(e); }
    },
    async putBatched(k, v, o = {}) { // queue a DO-mirror put for the end-of-tick kc_mput flush (kvFlush); read-your-writes via memo, same as put. ONLY for per-tick state claims whose exactly-once guard is a kc_claim (kickoffTick ko: state, mcPublish claimKey) — a lost batch is re-derived next tick and the claim still blocks dupes. NEVER for kc_claim itself.
      v = String(v); memo.set(k, v);
      if (KV_ONLY.test(k)) return kvPut(k, v, o); // KV-only keys never touch the DO
      putBatch.set(k, { v, ttl: ttlOf(o) });
    },
    async flushBatched() { // one kc_mput (≤128 items) per chunk; per-key kc_put fallback, then legacy KV if the DO is down (same contract as put)
      if (!putBatch.size) return;
      const items = [...putBatch.entries()].map(([k, e]) => ({ k, v: e.v, ttl: e.ttl, rq: !!e.rq }));
      putBatch.clear();
      // 2026-11-24 (Fix 1b correction): a re-queued item is a RETRY — the
      // latched doDown fast-path below would send it straight to the raw-KV
      // fallback (skipped for diagnostics) and then drop it (rq items are
      // never re-queued twice), so the retry would never attempt the DO at
      // all. Clearing the latch gives kc_mput one more shot; a fresh failure
      // re-latches it in the catch below. Bounded: at most one extra DO call
      // per flushBatched while the DO is down. (Scope note: putBatch is
      // per-wrapper = per-invocation, so a re-queue only survives to a later
      // kvFlush in the SAME tick; if the DO is down for the whole tick the
      // batch is lost at tick end. GUARD_BUF is the cross-tick safety net
      // only for failures before queuing.)
      if (items.some((it) => it.rq)) doDown = false;
      const failed = []; // GUARD-LOG RESTORE (2026-11-24, Fix 1b): items whose durable write AND every per-key fallback failed — re-queued below instead of vanishing with the clear() above
      // 2026-11-24 (Fix 1b correction): failure is tracked PER ITEM, not per
      // chunk — the old okAny let one surviving key swallow the rest of the
      // chunk. And keys matching KVB_MEM/NO_FALLBACK (guard:log and other
      // diagnostics/caches) NEVER fall back to raw KV: S.put keeps them
      // memory-only when the DO is down, and a raw guard:log write both burns
      // KV quota and lands where /?review=1 never reads it. Such items fail
      // here, so the re-queue below retries them on the next kvFlush.
      const noRaw = (k) => KVB_MEM.test(k) || NO_FALLBACK.test(k);
      for (let i = 0; i < items.length; i += 128) {
        const chunk = items.slice(i, i + 128);
        if (doDown) { for (const it of chunk) { if (noRaw(it.k)) { failed.push(it); continue; } try { await kvPut(it.k, it.v, { expirationTtl: it.ttl || undefined }); } catch { failed.push(it); } } continue; }
        try { await DO({ op: "kc_mput", items: chunk.map((it) => ({ k: it.k, v: it.v, ttl: it.ttl })) }); }
        catch { doDown = true; for (const it of chunk) { let ok = false; try { await DO({ op: "kc_put", k: it.k, v: it.v, ttl: it.ttl }); ok = true; } catch {} if (!ok && !noRaw(it.k)) { try { await kvPut(it.k, it.v, { expirationTtl: it.ttl || undefined }); ok = true; } catch {} } if (!ok) failed.push(it); } } // per-key put failed too (DO down): same legacy-KV fallback as put — except diagnostics/caches, which fail into the re-queue instead of raw KV
      }
      for (const it of failed) if (!it.rq) putBatch.set(it.k, { v: it.v, ttl: it.ttl, rq: true }); // re-queue once: the exactly-once guard is kc_claim, never the batch; a re-queued guard:log is retried by the next kvFlush. Items already re-queued once are dropped, so a permanently-dead DO cannot grow the batch without bound (putBatch is per-invocation).
    },
    async idxAppend(k, rec, ttl) { // KV LIST FIX (2026-11-26): atomic per-match index append via the DO (kc_idxappend) — one DO call per posted goal, no worker-side read-modify-write. Memo is dropped on success so the next get() in this invocation re-reads the fresh index. DO down / level-2 shed: best-effort raw-KV read-modify-write of the same key/shape (union of the memo copy + the raw copy, so no entry is lost), so the S.get() fallback path still finds it; a lost append only fails open to feed minutes (same as the old rawMark best-effort). Never throws.
      try {
        if (!k || !rec || typeof rec.m !== "string") return false;
        if (!doDown) { try { const r = await DO({ op: "kc_idxappend", k, rec, ttl: ttl || 86400 }); if (r && r.ok) { memo.delete(k); return true; } } catch (e) { if (String((e && e.message) || e) !== "do shed") doDown = true; } }
        let arr = [];
        const pushAll = (p) => { if (Array.isArray(p)) for (const r of p) if (Array.isArray(r) && r.length >= 3) { const kk = r[0] + "|" + r[1] + "|" + r[2]; if (!arr.some((x) => (x[0] + "|" + x[1] + "|" + x[2]) === kk)) arr.push([r[0], r[1], r[2]]); } };
        try { const mv = memo.get(k); if (mv) pushAll(JSON.parse(mv)); } catch {}
        try { pushAll(JSON.parse((await kv.get(k)) || "[]")); } catch {}
        const key = rec.m + "|" + rec.t + "|" + rec.p;
        if (!arr.some((r) => (r[0] + "|" + r[1] + "|" + r[2]) === key)) arr.push([rec.m, rec.t, rec.p]);
        memo.set(k, JSON.stringify(arr));
        await kvPut(k, JSON.stringify(arr), { expirationTtl: ttl || 86400 });
        return true;
      } catch { return false; }
    },
    async delete(k) {
      memo.set(k, null); putBatch.delete(k); // a delete supersedes any queued batch for this key
      if (KV_ONLY.test(k)) return kvDel(k);
      if (!doDown) { try { await DO({ op: "kc_del", k }); return; } catch { doDown = true; } }
      if (kvb) { if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) { DMEM.delete(k); return; } dmemSet(k, null, 3600); if (!(await kvbAllow(env, k))) return; }
      if ((await lvl()) < 2) { KV_STATS.d++; try { await kv.delete(k); } catch (e) { kvErr(e); } }
    },
    async list(o) { // never needed by goalbot code; guarded so a future caller can't burn the 1k/day list cap
      if (guard && (await lvl()) >= 1) return { keys: [], list_complete: true };
      KV_STATS.l++; try { return await kv.list(o); } catch (e) { kvErr(e); return { keys: [], list_complete: true }; }
    },
  };
  return { ...env, STATE: S };
}
// Durable Object side (QuotaDO storage, keys "kc:<key>" = {v, e(ms, 0 = none)} / {tomb, e})
async function kcHandle(st, b) {
  const now = Date.now(), K = (k) => "kc:" + k;
  if (b.op === "kc_mget") {
    const m = {}, keys = (b.keys || []).slice(0, 128);
    const got = await st.get(keys.map(K)); // Map
    for (const k of keys) { const e = got.get(K(k)); if (e && (!e.e || e.e > now)) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; }
    return { ok: true, m };
  }
  if (b.op === "kc_put") {
    await st.put(K(b.k), { v: String(b.v), e: b.ttl ? now + b.ttl * 1000 : 0 });
    KC_PUTS++; if (KC_PUTS % 300 === 0) await kcPrune(st, now);
    return { ok: true };
  }
  if (b.op === "kc_mput") { // batch put (DO-quota batching, 2026-11-19): same per-item semantics as kc_put, ≤128 items/call (mirror of kc_mget's cap). Items are {k, v, ttl} objects (arrays [k, v, ttl] also accepted).
    const items = (b.items || []).slice(0, 128);
    for (const it of items) {
      const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0;
      if (k == null || v == null) continue;
      await st.put(K(k), { v: String(v), e: ttl ? now + ttl * 1000 : 0 });
    }
    const before = KC_PUTS; KC_PUTS += items.length;
    if (Math.floor(KC_PUTS / 300) !== Math.floor(before / 300)) await kcPrune(st, now); // same ~every-300-puts prune cadence as kc_put
    return { ok: true, n: items.length };
  }
  if (b.op === "kc_claim") { const e = await st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now)) return { ok: false, v: e.v }; await st.put(K(b.k), { v: String(b.v || "1"), e: now + (b.ttl || 43200) * 1000 }); return { ok: true }; } // atomic put-if-absent (DO is single-threaded)
  if (b.op === "kc_claims") { // DO RADICAL (2026-11-19): batch atomic claims — one DO call for N put-if-absent claims (claimMinKeys min-1/min/min+1). Per-key results; single-threaded so the batch is atomic. kc_claim itself is UNCHANGED (never batched by the v126 rule).
    const items = (b.items || []).slice(0, 128), results = [];
    for (const it of items) {
      const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 43200;
      if (k == null) { results.push({ k, ok: false }); continue; }
      const e = await st.get(K(k));
      if (e && !e.tomb && (!e.e || e.e > now)) { results.push({ k, ok: false, v: e.v }); continue; }
      await st.put(K(k), { v: String(v || "1"), e: now + (ttl || 43200) * 1000 });
      results.push({ k, ok: true });
    }
    return { ok: true, results };
  }
  if (b.op === "kc_idxappend") { // KV LIST FIX (2026-11-26): atomic per-match posted-goals index append. The DO is single-threaded, so read-append-write here cannot lose a goal the way a worker-side KV read-modify-write can (two isolates appending two goals in one tick, or two goals in one tick). Value is a JSON array of [min, teamKey, pk] triples under key mcgoalidx:<fmId>; exact-triple dedupe, so a re-post attempt never doubles the entry. TTL 24h like the old mcgoal: markers. Returns {ok, n}.
    const k = K(b.k), e = await st.get(k); let arr = [];
    try { const p = e && !e.tomb && e.v ? JSON.parse(e.v) : []; if (Array.isArray(p)) arr = p; } catch {}
    const rec = b.rec || {};
    if (typeof rec.m !== "string" || typeof rec.t !== "string" || typeof rec.p !== "string") return { ok: false };
    const key = rec.m + "|" + rec.t + "|" + rec.p;
    if (!arr.some((r) => Array.isArray(r) && r.length >= 3 && (r[0] + "|" + r[1] + "|" + r[2]) === key)) arr.push([rec.m, rec.t, rec.p]);
    await st.put(k, { v: JSON.stringify(arr), e: now + (b.ttl || 86400) * 1000 });
    KC_PUTS++; if (KC_PUTS % 300 === 0) await kcPrune(st, now);
    return { ok: true, n: arr.length };
  }
  if (b.op === "kc_del") { await st.put(K(b.k), { tomb: 1, e: now + 30 * 86400000 }); return { ok: true }; }
  if (b.op === "kc_list") { // D1 backfill (2026-11-26): enumerate the DO's kc: rows, paginated. startAfter = last key returned (full "kc:..." form). Returns live-or-expired entries; the caller filters by expiry.
    const L = await st.list({ prefix: b.prefix || "kc:", limit: Math.min(+b.limit || 500, 2000), ...(b.startAfter ? { startAfter: b.startAfter } : {}) });
    const entries = []; for (const [k, e] of L) entries.push({ k, v: e && e.v, e: e && e.e });
    return { ok: true, entries };
  }
  if (b.op === "kc_stats") { // per UTC day KV op counters + throttle level (self-measured; watchdog reports its own ops as ext.wd)
    const dk = "kvc:" + new Date(now).toISOString().slice(0, 10), cur = (await st.get(dk)) || { r: 0, w: 0, d: 0, err: 0 };
    let dirty = false;
    if (b.add) { for (const x of ["r", "w", "d", "l", "err", "q"]) cur[x] = (+cur[x] || 0) + (+b.add[x] || 0); if (b.add.lastErr) cur.lastErr = b.add.lastErr; dirty = true; }
    if (b.ext && b.src) { const sk = String(b.src).slice(0, 8), o = (cur.ext = cur.ext || {})[sk] || {}; for (const x of ["r", "w", "d", "l", "err"]) o[x] = (+o[x] || 0) + (+b.ext[x] || 0); cur.ext[sk] = o; dirty = true; } // per-tick increments from the watchdog
    const tot = {}, pct = {};
    for (const x of ["r", "w", "d", "l"]) { tot[x] = (+cur[x] || 0) + (KV_GW_RESERVE[x] || 0) + Object.values(cur.ext || {}).reduce((a, e) => a + (+e[x] || 0), 0); pct[x] = Math.round(100 * tot[x] / KV_LIMITS[x]); }
    pct.q = Math.round(100 * (+cur.q || 0) / KV_LIMITS.q);
    const mx = Math.max(pct.r, pct.w, pct.d, pct.l);
    let L = mx >= KV_THR[1] ? 2 : mx >= KV_THR[0] ? 1 : 0, why = L ? `${mx}% of a free KV cap` : "";
    if ((b.add && isLimitErr(b.add.lastErr)) || (b.ext && b.ext.limitHit)) { L = 2; why = "KV refused: " + String((b.add && b.add.lastErr) || "watchdog saw 429").slice(0, 80); }
    if (b.lvl != null && +b.lvl > L) { L = Math.min(2, +b.lvl); why = String(b.why || "set by watchdog").slice(0, 80); }
    if (L > (+cur.lvl || 0)) { cur.lvl = L; cur.why = why; cur.lvlAt = new Date(now).toISOString(); dirty = true; } // only rises within a UTC day
    if (dirty) await st.put(dk, cur);
    return { ok: true, day: dk.slice(4), ...cur, lvl: +cur.lvl || 0, tot, pct, reserve: KV_GW_RESERVE };
  }
  return { ok: false };
}
let KC_PUTS = 0;
async function kcPrune(st, now) { // drop expired cache rows/tombstones (rows read are cheap on SQLite DOs)
  try { const L = await st.list({ prefix: "kc:", limit: 2000 }); const dead = []; for (const [k, e] of L) if (e && e.e && e.e < now) dead.push(k);
    for (let i = 0; i < dead.length; i += 128) await st.delete(dead.slice(i, i + 128)); } catch {}
}
let KV_FLUSH_AT = 0; // DO RADICAL (2026-11-19): the kc_stats report is sent at most once per 5 min per isolate (was once per invocation = ~60 DO calls/hour just for stats); counts accumulate in KV_STATS and stay exact, only delayed
let KV_FLUSH_CHAIN = Promise.resolve(); // GUARD-LOG RESTORE (2026-11-24): serialize flushes per isolate — guardFlush is read-modify-write on one shared guard:log (get → merge → putBatched → kc_mput); two concurrent flushes (child waitUntil vs parent chain-end, foEvaluate vs chain) both read the same base list and the last kc_mput wins, dropping the other's batch. Chaining costs no KV/DO ops; an empty-buffer flush is a no-op.
async function kvFlush(env) { const p = KV_FLUSH_CHAIN.then(() => kvFlushInner(env)).catch(() => null); KV_FLUSH_CHAIN = p.catch(() => null); return p; }
async function kvFlushInner(env) { // add this invocation's KV op counts (+ DO request count) to today's record (one DO call, no KV write); the DO raises the level itself
  try { await d1Reconcile(env); } catch {} // D1 recovery first: replay KV-fallback markers (no-op when D1 is off or nothing is pending); the d1_recovered line it logs rides the guardFlush below
  try { if (new Date().getMinutes() === 0) await d1Cleanup(env); } catch {} // hourly D1 hygiene (throttled to once/hour/isolate inside d1Cleanup)
  try { await guardFlush(env); } catch {} // batched guard lines first (one get + one putBatched for the whole invocation, not per guardLog call)
  try { if (env && env.STATE && env.STATE.flushBatched) await env.STATE.flushBatched(); } catch {} // batched kc_mput first, so the stats call counts its DO calls too (no-op on the raw env in GOALBOT.fetch — only the scheduled path queues batched puts)
  if (Date.now() - KV_FLUSH_AT < 300e3) return; // stats report throttled: counts keep accumulating in KV_STATS
  const a = KV_STATS; KV_STATS = { r: 0, w: 0, d: 0, l: 0, err: 0, q: 0, lastErr: "" };
  if (!a.r && !a.w && !a.d && !a.l && !a.err && !a.q) return;
  KV_FLUSH_AT = Date.now(); a.q += 1; // this call
  try { const s = await quotaDO(env, { op: "kc_stats", add: a }); if (s && s.lvl > KV_LVL) { KV_LVL = s.lvl; KV_LVL_AT = Date.now(); KV_LVL_DAY = s.day; } if (s && s.pct && typeof s.pct.q === "number") { DO_Q_PCT = s.pct.q; DO_Q_AT = Date.now(); } } catch {} // DO RADICAL: the stats reply also refreshes the DO-usage signal (no extra call)
}
async function kvUsage(env) { try { return await quotaDO(env, { op: "kc_stats" }); } catch (e) { return { err: String(e).slice(0, 80) }; } }

// ===== Success-only daily counters (2026-11-19, counter fix) =====
// bumpOkDay increments a VERIFIED-SUCCESS counter (<prefix><UTC date>, e.g.
// "zokday:2026-11-19"). It is called ONLY next to the <leg>ok record, only when
// the leg returns a verified publish. The attempt counters (<leg>day:) are NOT
// touched — they keep driving the daily caps. Same 2-day TTL as the attempts.
async function bumpOkDay(env, prefix) {
  const k = prefix + new Date().toISOString().slice(0, 10);
  try { await env.STATE.put(k, String(parseInt((await env.STATE.get(k)) || "0") + 1), { expirationTtl: 172800 }); } catch {}
}

// ===== Pre-send error detector (2026-11-22, FT-miss radical) =====
// A fetch() that throws BEFORE any network activity means the request was
// NEVER sent — there is nothing to "assume published" and nothing to look up.
// The proven case is the Workers 50-subrequest/invocation budget: fetch()
// throws "Too many subrequests by single Worker invocation" synchronously,
// yet hermosoPost/woopPost/bufferPost0/zernioPost all recorded it as a
// successful publish (hSent/wSent set BEFORE the fetch). The Real Madrid FT
// died exactly this way at 22:03:58Z (Hermoso "assumed", mcft claim set, no
// retry ever). Any leg that hits this returns the "budget" sentinel instead
// of false/assumed: bufferPost short-circuits the chain (later legs would
// hit the same wall) and the caller releases its claims so the next tick —
// a fresh 50-subrequest budget — retries. Timeouts are NOT pre-send (the
// request may have gone out) and keep the old assume/lookup behaviour.
const isPreSendErr = (why) => /too many subrequests/i.test(String(why || ""));
// ===== WoopSocial (3rd publisher, free, unlimited posts, max 5 concurrent req/key). Media must be uploaded to its library first.
// Success ONLY when socialAccountPosts[].deliveryStatus == PUBLISHED. Secret WOOP_KEY; vars WOOP_ON, WOOP_ACCOUNT, WOOP_PROJECT. KV wskip / wok / werr.
async function woopPost(env, text, image = "", video = "", fbType = "post") {
  if (env.WOOP_ON !== "true" || !env.WOOP_KEY) return false;
  if (await env.STATE.get("wskip")) return false;
  const media = video || image;
  const ptype = fbType === "story" ? "STORY" : fbType === "reel" ? "REEL" : video ? "VIDEO" : image ? "IMAGE" : "TEXT_ONLY";
  if (ptype !== "TEXT_ONLY" && !media) return false;
  const base = "https://api.woopsocial.com/v1", acct = env.WOOP_ACCOUNT || "188444449943060480", proj = env.WOOP_PROJECT || "188444136934735872";
  const A = { authorization: "Bearer " + env.WOOP_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const call = async (url, init = {}) => { for (let i = 0; i < 3; i++) { const r = await fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); if (r.status !== 429) return r; await new Promise((res) => setTimeout(res, 1500)); } return fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); };
  const fbOf = (p) => (p?.socialAccountPosts || []).find((x) => x.socialAccountId === acct || x.platform === "FACEBOOK") || {};
  let ok = false, why = "", pid = null, wSent = false, wBudget = false;
  try {
    const item = { text };
    if (media) {
      item.media = [];
      for (const one of video ? [video] : asList(image)) { // album = several images, uploaded one by one
        const m = await fetch(one, { signal: AbortSignal.timeout(30000) });
        if (!m.ok) throw new Error("media fetch " + m.status);
        const fd = new FormData();
        fd.append("file", new Blob([await m.arrayBuffer()], { type: m.headers.get("content-type") || (video ? "video/mp4" : "image/jpeg") }), video ? "media.mp4" : "media.jpg");
        const u = await call(`${base}/media?projectId=${proj}`, { method: "POST", body: fd, signal: AbortSignal.timeout(60000) });
        const mid = (await u.json().catch(() => ({})))?.mediaId;
        if (!mid) throw new Error("media upload " + u.status);
        item.media.push({ type: "MEDIA_LIBRARY", mediaId: mid });
      }
    }
    const body = { content: [item], schedule: { type: "PUBLISH_NOW" }, socialAccounts: [{ platform: "FACEBOOK", socialAccountId: acct, postType: ptype }], autoDeleteMediaAfterPublish: true };
    wSent = true;
    const r = await call(`${base}/posts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(45000) });
    const d = await r.json().catch(() => ({}));
    pid = d?.id;
    if (![200, 201].includes(r.status) || !pid) throw new Error(`${r.status} ${JSON.stringify(d).slice(0, 250)}`);
    let st = fbOf(d).deliveryStatus, err = fbOf(d).errorMessage;
    for (let i = 0; i < 5 && !["PUBLISHED", "FAILED"].includes(st); i++) {
      await new Promise((res) => setTimeout(res, 6000));
      try { const p = await (await call(`${base}/posts/${pid}`, { signal: AbortSignal.timeout(10000) })).json(); if (fbOf(p).deliveryStatus) { st = fbOf(p).deliveryStatus; err = fbOf(p).errorMessage; } } catch {}
    }
    if (st === "PUBLISHED") ok = true;
    else if (st === "FAILED") why = "FAILED " + String(err || "").slice(0, 250);
    else { // only NOT_STARTED can be deleted; SENDING = going out -> count as published so Make does not duplicate it
      const r3 = await call(`${base}/posts/${pid}`, { method: "DELETE", signal: AbortSignal.timeout(10000) }).catch(() => null);
      if (r3 && r3.status === 204) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
    }
  } catch (e) { why = why || String(e).slice(0, 300);
    if (isPreSendErr(why)) { wBudget = true; } // 2026-11-22: subrequest budget — the POST never left the Worker; never assume, signal budget so the chain stops and the caller retries next tick
    else if (wSent && !pid && !/^(?:Error: )?\d{3} /.test(why)) { ok = true; why = "assumed (POST sent, no answer): " + why; } // never let the next publisher duplicate it
  }
  if (!ok) await env.STATE.put("werr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else { await env.STATE.put("wok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why }), { expirationTtl: 1209600 }); await bumpOkDay(env, "wokday:"); } // wokday = verified successes only (Woop has no attempt counter; ?wstat today = wokday)
  return wBudget ? "budget" : ok;
}
// ===== Zernio (2nd publisher, free: 100 FB posts/day, 25/h, 60 req/min). Success ONLY when the Facebook entry is "published" =====
// Secret ZERNIO_KEY (profile-scoped key "kahwa-goalbot-worker"), var ZERNIO_ON=true, ZERNIO_ACCOUNT, ZERNIO_DAILY. KV zskip / zday:<date> / zok / zerr.
async function zernioFind(api, H, text, why) { // -> {ok, pid, why}; found & not failed = published/going out; lookup impossible = assumed (never risk a duplicate)
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(`${api}?limit=10`, { headers: H, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error("list " + r.status);
      const L = (await r.json())?.posts || [];
      const hit = L.find((p) => String(p.content || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || 0) < 900e3);
      if (hit) { const st = fb(hit).status || hit.status; return st === "failed" || st === "cancelled" ? { ok: false, pid: hit._id, why: why + " | found " + st } : { ok: true, pid: hit._id, why: "found after error (" + st + ")" }; }
    } catch (e) { return { ok: true, pid: null, why: "assumed (no response, lookup failed): " + why }; }
    if (!i) await new Promise((res) => setTimeout(res, 6000));
  }
  return { ok: false, pid: null, why: why + " | not created" };
}
async function zernioPost(env, text, image = "", video = "", fbType = "post") {
  if (env.ZERNIO_ON !== "true" || !env.ZERNIO_KEY) return false;
  if (await env.STATE.get("zskip")) return false; // 429 cooldown
  const day = "zday:" + new Date().toISOString().slice(0, 10);
  const n = parseInt((await env.STATE.get(day)) || "0");
  if (n >= parseInt(env.ZERNIO_DAILY || "95")) return false;
  const media = video || image;
  if (fbType === "story" && !media) return false;
  const ent = { platform: "facebook", accountId: env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a" };
  if (fbType === "story" || fbType === "reel") ent.platformSpecificData = { contentType: fbType };
  const body = { content: text, platforms: [ent], publishNow: true };
  if (media) body.mediaItems = video ? [{ type: "video", url: video }] : asList(image).map((u) => ({ type: "image", url: u })); // album = several images
  const H = { "content-type": "application/json", authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  const api = "https://zernio.com/api/v1/posts";
  let ok = false, why = "", pid = null, zResp = false, zBudget = false;
  try {
    const r = await fetch(api, { method: "POST", signal: AbortSignal.timeout(45000), headers: { ...H, "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(body) });
    zResp = true;
    const d = await r.json().catch(() => ({}));
    pid = d?.post?._id;
    let st = fb(d?.post).status, err = fb(d?.post).errorMessage;
    if (r.status === 409 && d?.details?.existingPostId) { // same content already sent within 24h: success only if that one is published
      const r2 = await fetch(`${api}/${d.details.existingPostId}`, { headers: H, signal: AbortSignal.timeout(10000) });
      st = fb((await r2.json().catch(() => ({})))?.post).status; ok = st === "published"; why = "409 dup " + st;
    } else if (r.status === 429) {
      const ra = Math.max(60, Math.min(3600, parseInt(r.headers.get("retry-after") || "300") || 300));
      await env.STATE.put("zskip", "429", { expirationTtl: ra }); why = "429 " + JSON.stringify(d).slice(0, 250);
    } else if (![200, 201, 207].includes(r.status) || !pid) {
      why = `${r.status} ${JSON.stringify(d).slice(0, 250)}`;
    } else {
      for (let i = 0; i < 4 && !["published", "failed", "cancelled"].includes(st); i++) { // poll the platform status (a refusal can come as 207/200 + failed)
        await new Promise((res) => setTimeout(res, 5000));
        try { const r2 = await fetch(`${api}/${pid}`, { headers: H, signal: AbortSignal.timeout(10000) }); const p = (await r2.json().catch(() => ({})))?.post; if (fb(p).status) { st = fb(p).status; err = fb(p).errorMessage; } } catch {}
      }
      if (st === "published") ok = true;
      else if (st === "failed" || st === "cancelled") why = `${r.status} ${st} ${String(err || "").slice(0, 250)}`;
      else { // still pending: cancel so Make does not double-post; a published post cannot be deleted (400) -> it went out
        const r3 = await fetch(`${api}/${pid}`, { method: "DELETE", headers: H, signal: AbortSignal.timeout(10000) }).catch(() => null);
        const t3 = r3 ? await r3.text().catch(() => "") : "";
        if (r3 && r3.status === 400 && /publish/i.test(t3)) ok = true; else why = `timeout status ${st}; delete ${r3 && r3.status}`;
      }
    }
  } catch (e) { why = String(e).slice(0, 300);
    if (!zResp) { if (isPreSendErr(why)) zBudget = true; /* 2026-11-22: subrequest budget — the POST never left the Worker, so there is nothing to find; do NOT call zernioFind (its lookup would also throw and return a phantom "assumed") */ else ({ ok, pid, why } = await zernioFind(api, H, text, why)); } // timeout/network: it may have been published (2026-10-27 15:01 duplicate)
  }
  if (!zBudget) await env.STATE.put(day, String(n + 1), { expirationTtl: 172800 }); // zday = ATTEMPTS (drives zernioCapped / ZERNIO_DAILY) — see the counter note above the ?*stat handlers; a budget failure never reached Zernio, so it must not burn the daily cap
  if (!ok) await env.STATE.put("zerr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else { await env.STATE.put("zok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType }), { expirationTtl: 1209600 }); await bumpOkDay(env, "zokday:"); } // zokday = verified successes only
  return zBudget ? "budget" : ok;
}
// ===== Publisher chain v2 (2026-10-27 17:00 CET, user OK): Buffer -> Zernio -> WoopSocial -> ShapelessAI -> Hermoso -> Make (Make in callers, ALWAYS last).
// Stories: Zernio -> Buffer only (WoopSocial/ShapelessAI/Hermoso have no Facebook story route; Make never). Reels: Buffer -> Zernio -> WoopSocial
// as reels; ShapelessAI/Hermoso publish the video as a normal video post (reel slot released, like Make).
// A provider counts as success ONLY when Facebook publishing is confirmed (or still in flight and no longer cancellable -> assumed, to avoid duplicates).
// ===== Duplicate protection (audit 2026-10-27 19:10): kickoff posted twice (Zernio timed out but published -> WoopSocial posted again) and one goal
// posted twice (two feed messages for the same goal). One claim per EVENT (run) and one per identical publish (bufferPost), atomic in the DO, BEFORE any publisher.
async function sha16(s) { const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))); return [...new Uint8Array(h)].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join(""); }
// KV guard v2 (2026-10-28) + DO RADICAL (2026-11-19): fail-OPEN claims. DO (atomic) -> raw KV read+write (durable, budget-capped) -> isolate memory.
// When neither the DO nor KV answers, EVERY item goes out (not just CLAIM_CRIT = TOP match event): a missed goal is lost forever, a duplicate is
// only an extra post, and publishing must never stop. The memory mark stops this isolate repeating it; CLAIM_CRIT is kept (set/restored around
// TOP-event claims) but no longer gates the fail-open — the gate was the publishing-stop path.
const CLAIM_MEM = new Map(); let CLAIM_CRIT = false;
function evClaimTtl(kind) { // 2026-11-25 (duplicate Sabah-Barcelona HT, 41 min after the original): HT/FT/RED dedupe claims use 6h like goals — the feed keeps re-firing the same actor item while it stays in the actor window, so a 30-min TTL expired (~19:02Z) and the next re-attempt (19:13Z) re-posted. KO keeps 30 min here: it is already covered by the 6h ko:shared: key. The v89 orphan rationale does not re-open: publish happens in the same tick as the claim, and the Bellingham try/catch releases every claim on any throw between claim and publish — a held claim can only block a retry of the same single-instance event (one HT and one FT per match; reds are per-player/minute keys), never a different legitimate post.
  return (kind === "goal" || kind === "ht" || kind === "ft" || kind === "red") ? 6 * 3600 : 30 * 60;
}
async function claimOnce(env, key, ttl = 43200, v = "1") {
  // DO RADICAL (2026-11-19): claims are the publish gate — they must NEVER be
  // the reason a post dies. Order: DO (atomic, unless shedding at >=90%) ->
  // raw KV (durable, budget-capped) -> isolate memory (fail-open). When DO+KV
  // are BOTH down, the claim returns TRUE for every event (not just CLAIM_CRIT):
  // a missed goal is lost forever, a duplicate is only an extra post, and
  // Momo's order is that publishing never stops. Cross-isolate duplicate risk
  // on a DO+KV outage day is bounded (the ev: claim + the last:<actor> high-
  // water mark still stop re-processing inside each isolate; the 200/day cap
  // still binds). A [do-down] console marker is logged so the outage is visible.
  const exp = Date.now() + ttl * 1000;
  // D1 PRIMARY (2026-11-26): the atomic D1 claim is the publish gate when the
  // binding + flip are on. D1 win -> ALSO claim the DO copy (dual-write: the DO
  // stays the emergency store while D1 is primary); a DO copy that is already
  // claimed (backfill gap) vetoes the D1 win and the D1 row is released. D1
  // error -> d1_fallback + fall through to the existing DO->KV->memory path
  // (Momo 2026-11-26: KV is the automatic fallback; a D1 failure never skips
  // a post). tick:lock stays DO-only (migration §6 Q3).
  if (key !== "tick:lock" && d1On(env)) {
    try {
      if (await d1ClaimOne(env, key, ttl, v)) {
        try { const r2 = await quotaDO(env, { op: "kc_claim", k: key, ttl, v: String(v) }); if (r2 && r2.ok === false) { await d1Unclaim(env, key); return false; } } catch {}
        return true;
      }
      return false;
    } catch (e) { await d1NoteFallback(env, "claim", key, ttl, v); }
  }
  if (doLvl() < 2) { // level 2 (>=90% of the DO quota): skip the DO claim attempt entirely — the DO is nearly exhausted and a claim must not burn it; KV-first
    try { const r = await quotaDO(env, { op: "kc_claim", k: key, ttl, v: String(v) }); if (r && typeof r.ok === "boolean") return r.ok; } catch {}
  }
  const mem = CLAIM_MEM.get(key); if (mem && mem > Date.now()) return false; // claimed by this isolate while the DO was down
  const raw = (env.STATE && env.STATE.raw) || env.STATE;
  try { if (await raw.get(key)) return false; if (env.KV_BUDGET !== "false" && !(await kvbAllow(env, "ev:"))) throw new Error("kv budget"); await raw.put(key, String(v), { expirationTtl: Math.max(60, ttl) }); CLAIM_MEM.set(key, exp); return true; } catch {}
  if (CLAIM_MEM.size > 5000) CLAIM_MEM.clear();
  console.log("[do-down] claimOnce fail-open: " + key + " (DO+KV unreachable; publishing continues)");
  CLAIM_MEM.set(key, exp); return true;
}
async function claimMany(env, items) { // DO RADICAL (2026-11-19): batch claim — one kc_claims DO call for N keys; returns booleans aligned with items. On DO failure (or at level 2) falls back to per-key claimOnce (KV + fail-open) — same semantics, more calls.
  const list = (items || []).map((it) => (typeof it === "string" ? { k: it, ttl: 43200, v: "1" } : it));
  if (!list.length) return [];
  if (d1On(env) && list.every((it) => it.k !== "tick:lock")) { // D1 PRIMARY: one atomic batch for all keys; DO cross-check on the winners (same veto as claimOnce); D1 error -> fall through to the DO/KV path below
    try {
      const won = await d1ClaimMany(env, list);
      const winIdx = won.map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
      if (winIdx.length) {
        try {
          const r2 = await quotaDO(env, { op: "kc_claims", items: winIdx.map((i) => list[i]) });
          if (r2 && Array.isArray(r2.results)) { for (let j = 0; j < winIdx.length; j++) { if (!r2.results[j].ok) { await d1Unclaim(env, list[winIdx[j]].k); won[winIdx[j]] = false; } } }
        } catch {}
      }
      return won;
    } catch (e) { for (const it of list) await d1NoteFallback(env, "claim", it.k, it.ttl, it.v); }
  }
  if (doLvl() < 2) {
    try { const r = await quotaDO(env, { op: "kc_claims", items: list }); if (r && Array.isArray(r.results) && r.results.length === list.length) return r.results.map((x) => !!x.ok); } catch {}
  }
  const out = [];
  for (const it of list) out.push(await claimOnce(env, it.k, it.ttl, it.v));
  return out;
}
async function unclaim(env, key) { CLAIM_MEM.delete(key); // v98 (restored 2026-11-20 v99: the line was lost from the live-sync file — without it a failed publish's retry stays blocked for the full TTL whenever the DO is down, because claimOnce consults CLAIM_MEM before the store)
  if (d1On(env)) await d1Unclaim(env, key); // D1 PRIMARY: release the D1 claim row too (mirrors the DO release below)
  try { const r = await quotaDO(env, { op: "kc_del", k: key }); if (r && r.ok) return; } catch {} try { await env.STATE.delete(key); } catch {} }
function evKey(kind, ar, day = new Date().toISOString().slice(0, 10)) { // same match event -> same key, whatever bot/wording ("هدددف" vs "هدف! X يسجل")
  const L = String(ar || "").split("\n"), first = (L[0] || "").replace(/[^\p{L}\p{N}:\s]/gu, "").replace(/\s+/g, " ").trim();
  const sc = L.filter((l) => l.trim().startsWith("🔸")).map((l) => l.replace(/🔸/g, "").replace(/\s+/g, " ").trim()).sort();
  if (kind === "ko") { const m = first.match(/انطلاق المباراة:?\s*(.+?)\s+ضد\s+(.+)$/); return "ko|" + day + "|" + (m ? [m[1].trim(), m[2].trim()].sort().join("|") : first); }
  if (kind === "goal" && sc.length >= 2) { // 2026-11-16: goal dedupe must be SCORE-INDEPENDENT — the same goal is re-reported as the score changes (Ferguson OG: 1-0, 2-0, 3-0 = 4 posts). Headline (scorer + minute) + team names (no scores) identify the event.
    const teams = sc.map((l) => l.replace(/:\s*\d+\s*$/, "").trim()).sort();
    return kind + "|" + day + "|" + teams.join("|") + "|" + first; }
  if ((kind === "ft" || kind === "ht" || kind === "var") && sc.length >= 2) return kind + "|" + day + "|" + sc.join("|");
  return kind + "|" + day + "|" + first;
}
async function unclaimAll(env, keys) { for (const k of (keys || [])) await unclaim(env, k); } // 2026-11-17 v81: release every minute key claimed by claimMinKeys (exact ±1)
function evMinKey(kind, ar, day = new Date().toISOString().slice(0, 10)) { // 2026-11-17 v81: evGoalMinKey generalized to ALL minute-bearing kinds (goal/red/var/pen) — 2026-11-17 (Saudi red card 50' nameless + 51' Lajami): the same event can be reported twice with the minute off by one (two actors, or FotMob vs actor) and/or a different name rendering. Minute + team names identify the same event whatever the name rendering or the score at report time. Trade-off: two DIFFERENT events in the same match at the same minute share this key and the second is dropped — rare, and the FT post still carries all scorers. Returns "" when no minute/score-lines can be read (caller skips the claim). v74 origin: China-Bahrain 37' goal posted twice, 2 s apart — the goal ev: key embeds the scorer's name, so two romanizations of ONE player (Abdueli vs Abduweli Behram) hash to different ev: keys and both paths post.
  const L = String(ar || "").split("\n");
  const m = (L[0] || "").match(/في الدقيقة\s*([\d+]+)/);
  if (!m) return "";
  const sc = L.filter((l) => l.trim().startsWith("🔸")).map((l) => l.replace(/🔸/g, "").replace(/\s+/g, " ").trim().replace(/:\s*\d+\s*$/, "").trim()).sort();
  if (sc.length < 2) return "";
  return (kind === "goal" ? "goalmin" : kind + "min") + "|" + day + "|" + sc.join("|") + "|" + m[1];
}
function evGoalMinKey(ar, day = new Date().toISOString().slice(0, 10)) { return evMinKey("goal", ar, day); } // v74 wrapper — kept for the existing tests (test-china-dup.mjs); same key as before
function minScorerKey(kind, ar) { // surname key of the event's named scorer, Arabic-normalised — "" when the caption names nobody (VAR, nameless red/pen)
  const first = String(ar || "").split("\n")[0] || "";
  let n = "";
  if (kind === "goal") { const m = first.match(/هدف(?: عكسي)?!?\s+(.+?)\s+يسجل/); n = m ? m[1] : ""; }
  else if (kind === "red") { const m = first.match(/بطاقة حمراء لـ?(.+?)\s*\(/); n = m ? m[1] : ""; } // "ل" + optional tatweel: toArabic writes "لـعلي" (lam+U+0640), hand-written captions write "لعلي"
  else if (kind === "pen") { const m = first.match(/ضربة جزاء ضائعة!?\s+(.+?)\s+يضيّع/); n = m ? m[1] : ""; }
  if (!n) return "";
  // 2026-11-23 (sports audit, Esposito duplicate): the same scorer rendered
  // "إسبوسيتو" (س) in one post and "إسبوزيتو" (ز) in the other, so the
  // scorer key differed and the duplicate slipped through every dedupe
  // layer. Sibilants collapse to one class in the KEY only (never in the
  // caption): س/ص/ز/ظ/ذ/ث are the same sound family in transliteration.
  const norm = String(n).replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[سصزظذث]/g, "س");
  const toks = norm.replace(/[^\u0600-\u06FFa-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  return toks[toks.length - 1] || "";
}
async function claimMinKeys(env, kind, ar, actor, ttl = 30 * 60) { // 2026-11-17 v81: claim the minute keys for the event — scorer keys min-1/min, nameless min-1/min/min+1 — so two renderings of ONE event whose minutes differ by one (Saudi 50' vs 51') still collide. Returns the claimed ["ev:..."] keys (empty array when the caption carries no minute — nothing to claim), or null when a key was already claimed (dup) — any keys claimed in this call are released first. The caller releases the returned keys on post failure (v78 pattern). 2026-11-20 (duplicate Ronaldo goal): GOALS use a 6h TTL (the feed/mustCover cross-path dedupe must survive past the 30-min v89 window); other kinds keep 30 min. 2026-11-25 (duplicate Sabah-Barcelona HT): HT/FT/RED use 6h too, via evClaimTtl — the feed keeps re-firing the same actor item past the 30-min window and the duplicate fired 41 min after the original.
  const base = evMinKey(kind, ar);
  if (!base) return [];
  const m = base.match(/\|([\d+]+)$/);
  if (!m) return [];
  const raw = m[1];
  const gm = goalMin(raw);
  const sk = minScorerKey(kind, ar);
  const basePrefix = base.slice(0, base.lastIndexOf("|") + 1); // "goalmin|day|teamA|teamB|"
  // 2026-11-21 (One Gate leftovers, code-trace class 12): the ±1 tolerance dropped REAL adjacent-minute goals (44' + 45' in one match
  // collide: each claims min-1/min/min+1 with a teams-only key). The minute key now carries the event's scorer (surname, Arabic-normalised)
  // when the caption names one, so two DIFFERENT scorers a minute apart no longer collide — while the SAME event re-reported a minute
  // off (v74/v81: 37' Abdueli vs 38' Abduweli) still collides via the scorer keys. A named event ALSO claims its exact-minute scorer-less
  // key, so it still collides with a NAMELESS rendering of the same event (Saudi red 50' nameless vs 51' Lajami). Nameless events keep
  // today's scorer-less ±1. Minutes are TRUE minutes (goalMin: "90+4" -> 94; the old parseInt neighbours 89/91 never matched anything).
  // Residual: the same scorer twice in adjacent minutes (a brace at 44' + 45') still collides on the scorer keys — the FT post carries
  // both scorers, as before. 2026-11-26 (sports audit, Fernandes 48' pen + 50'): the scorer-key window was {gm-1, gm, gm+1} and a brace
  // 2' apart collided on the shared gm+1 key (48' claimed 47/48/49, 50' claimed 49/50/51) — the 50' goal was dropped as a duplicate and
  // never posted. The window is now {gm, gm-1} for named events: 1'-off re-reports still collide (a 48' goal re-reported at 49' claims
  // 49/48; at 47' claims 47/46), a 2'-apart brace does not. Nameless events keep {gm-1, gm, gm+1} (no scorer to separate them).
  const want = [];
  if (sk) {
    for (const r of [...new Set([String(gm), String(gm - 1)])]) want.push(basePrefix + sk + "|" + r);
    want.push(basePrefix + String(gm)); // exact-minute scorer-less key: collides with a nameless rendering of the same event
  } else {
    for (const r of [...new Set([String(gm), String(gm - 1), String(gm + 1)])]) want.push(basePrefix + r);
  }
  const keys = [];
  for (const w of want) keys.push("ev:" + (await sha16(w)));
  const oks = await claimMany(env, keys.map((k) => ({ k, ttl, v: actor }))); // DO RADICAL (2026-11-19): one kc_claims DO call (was 3 kc_claim calls); falls back to per-key claimOnce on DO failure
  if (oks.every(Boolean)) return keys;
  for (let i = 0; i < keys.length; i++) if (oks[i]) await unclaim(env, keys[i]); // release the ones we just claimed (dup path)
  return null;
}
let LAST_VIA = ""; // provider that published the last bufferPost() (for /bulletin "via")
let FORCE_LAST = null;
async function bufferPost(env, text, image = "", video = "", fbType = "post", opts = {}) {
  LAST_VIA = ""; FORCE_LAST = null;
  if (fbType === "story" && !(opts && opts.planned)) { await env.STATE.put("spbypass", JSON.stringify({ t: new Date().toISOString(), text: String(text).slice(0, 80) }), { expirationTtl: 604800 }).catch(() => {}); return "plan_block"; } // every story must come through postStory() (story plan)
  { const g = guardText(text), bi = asList(image).flatMap((u) => guardImageUrl(u)); // pre-publish validator: wrong/unresolved names never go out (truthy -> no Make fallback)
    if (g.block || bi.length) { await guardLog(env, "blocked", text, [...g.issues, ...bi.map((x) => "img:" + x)]); return "guard_block"; } }
  const pubK = env.PUB_DEDUPE === "false" ? "" : "pub:" + (await sha16([fbType, TAGS_V2_ON ? tgSplit(text)[0] : text, image, video].join("|"))); // hashtag v2: body only
  if (pubK && !(await claimOnce(env, pubK, 3600))) { await guardLog(env, "dup_publish", text, [fbType]); return "dup_block"; } // truthy: callers never fall back to Make. 2026-11-20 (duplicate Ronaldo goal): TTL 12h -> 1h — an orphaned pub: claim (tick killed between claim and release) blocked Galeno's true equalizer for 12h; 1h bounds the orphan window while still deduping same-tick retries. The claim is released on EVERY non-publish return via the try/finally below (quota_skip was the only orphan path; guard_block/plan_block happen before the claim).
  let published = false; // set true only when a leg really posted; the finally below releases pubK on EVERY non-publish path (quota_skip, throw, all legs failed) — 2026-11-20 (duplicate Ronaldo goal): the orphaned pub: claim blocked Galeno's true equalizer
  try {
  const g = await publishGate(env, fbType, text.slice(0, 80)); // daily quota gate (story/reel)
  if (!g.type) return "quota_skip"; // story quota full: skip silently (truthy so callers do not fall back)
  fbType = g.type;
  let chain = fbType === "story"
    ? [["zernio", zernioPost], ["buffer", bufferPost0]]
    : [["buffer", bufferPost0], ["zernio", zernioPost], ["woop", woopPost], ["hermoso", hermosoPost], ["shapeless", shapelessPost]];
  let force = ""; // one-shot real test (user OK 2026-10-27 17:30): KV force_pub = "shapeless,hermoso" -> next photo post via the first, the following via the second
  if (fbType === "post" && image && !Array.isArray(image) && !video && env.FORCE_PUB !== "false") { try { const f = await env.STATE.get("force_pub");
    if (f) { const [h, ...rest] = f.split(",").map((x) => x.trim()).filter(Boolean); if (chain.some(([n]) => n === h)) force = h;
      if (rest.length) await env.STATE.put("force_pub", rest.join(","), { expirationTtl: 3 * 86400 }); else await env.STATE.delete("force_pub");
      if (force) chain = [...chain.filter(([n]) => n === force), ...chain.filter(([n]) => n !== force)]; } } catch {} }
  let ok = false, asType = fbType;
  if (!force) { // adaptive failover (2026-11-06): a publisher cooling after 429/rate-limit (KV cool:<name>) goes to the end of the same chain
    const cool = await Promise.all(chain.map(([n]) => env.STATE.get("cool:" + n).catch(() => null)));
    chain.forEach(([n], i) => { if (cool[i]) COOLING.add(n); });
    chain = [...chain.filter((_, i) => !cool[i]), ...chain.filter((_, i) => cool[i])]; }
  for (const [name, fn] of chain) {
    let r = false;
    try { r = await fn(env, text, image, video, fbType); } catch (e) { r = false; }
    if (r === "budget") { ok = "budget"; break; } // 2026-11-22: subrequest budget exhausted — stop the chain now (every later leg would hit the same wall and could phantom-assume); the caller releases its claims and the next tick retries with a fresh budget
    if (r === true || (r && r.ok)) { ok = true; LAST_VIA = name; if (r && r.as) asType = r.as; if (COOLING.has(name)) { COOLING.delete(name); await env.STATE.delete("cool:" + name).catch(() => {}); } break; }
  }
  if (g.ts && (ok !== true || asType !== fbType)) await quotaRelease(env, fbType, g.ts); // reel published as plain video (or nothing published) -> give the slot back
  published = ok === true;
  if (force) { FORCE_LAST = { t: new Date().toISOString(), forced: force, ok, via: LAST_VIA, text: text.slice(0, 120), image, provider: JSON.parse((await env.STATE.get(force === "shapeless" ? "sok" : force === "hermoso" ? "hok" : "x")) || "null") };
    await env.STATE.put("force_log:" + force, JSON.stringify(FORCE_LAST), { expirationTtl: 30 * 86400 }); }
  return ok;
  } finally { if (!published && pubK) await unclaim(env, pubK).catch(() => {}); } // nothing went out (or the tick died mid-flight) -> the caller's Make fallback / a later retry may post it; a published post keeps its pub: claim for the 1h TTL
}

// Facebook/Graph error classifier used by /health and the watchdog: 190 dead token, 368 page checkpoint/temporarily blocked, 200 "API access blocked".
function classifyFbErr(s) {
  s = String(s || "");
  if (/api access blocked|cannot call api for app|account confirmation needed|unusual activity/i.test(s)) return "api_blocked";
  if (/(code|#|error)[^0-9]{0,12}368\b|\b368\b.*(block|checkpoint|temporar)|temporarily blocked|checkpoint/i.test(s)) return "checkpoint_368";
  if (/(code|#|error)[^0-9]{0,12}190\b|\b190\b|oauthexception|session has expired|access token.*(expired|invalid)|error validating access token|token.*(revoked|expired)/i.test(s)) return "dead_token_190";
  if (/(code|#|error)[^0-9]{0,12}(10|200|2\d\d)\b.*permission|pages_manage_posts|permission/i.test(s)) return "permission_200";
  return s ? "other" : "";
}

// ===== ShapelessAI (4th publisher, free: 10 posts per UTC day, 600 req/h). Facebook Page posts: text, <=10 images or 1 video. No stories/reels.
// Secret SHAPELESS_KEY (key "kahwa-goalbot-worker", scopes read/write/publish), vars SHAPELESS_ON, SHAPELESS_CONN, SHAPELESS_DAILY (10).
// KV: sday:<UTC date> (attempts, a failed post keeps its slot on the free plan), sskip (402 free_daily_cap until resetsAt / 429 / auth), sok, serr.
let RAW_S = null, RAW_H = null;
async function shapelessPost(env, text, image = "", video = "", fbType = "post") {
  RAW_S = null;
  if (env.SHAPELESS_ON !== "true" || !env.SHAPELESS_KEY) return false;
  if (fbType === "story") return false;
  if (fbType === "reel" && !video) return false;
  if (await env.STATE.get("sskip")) return false;
  const dayK = "sday:" + new Date().toISOString().slice(0, 10);
  const n = parseInt((await env.STATE.get(dayK)) || "0");
  if (n >= parseInt(env.SHAPELESS_DAILY || "10")) return false;
  const base = "https://shapelessai.com/api", conn = env.SHAPELESS_CONN || "156f60a5-0199-483a-9dba-3d399b14c51d";
  const A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "user-agent": "kahwa-goalbot" };
  let ok = false, why = "", pid = null, counted = false;
  const skip = async (v, ttl, exp) => env.STATE.put("sskip", String(v).slice(0, 120), exp ? { expiration: exp } : { expirationTtl: Math.max(60, ttl) });
  try {
    const body = { connectionId: conn, postText: text };
    const media = video || image;
    if (media) body.mediaKeys = [];
    for (const one of media ? (video ? [video] : asList(image)) : []) { // album = several images (ShapelessAI: <= 10)
      const m = await fetch(one, { signal: AbortSignal.timeout(30000) });
      if (!m.ok) throw new Error("media fetch " + m.status);
      const buf = await m.arrayBuffer();
      if (buf.byteLength > (video ? 30e6 : 10e6)) throw new Error("media too big " + buf.byteLength);
      const ext = video ? "mp4" : (/png/i.test(m.headers.get("content-type") || "") ? "png" : "jpg");
      const fn = `kahwa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const u = await fetch(`${base}/studio/attachments/${fn}`, { method: "PUT", headers: { ...A, "content-type": m.headers.get("content-type") || (video ? "video/mp4" : "image/jpeg") }, body: buf, signal: AbortSignal.timeout(60000) });
      const uj = await u.json().catch(() => ({}));
      const key = uj?.attachment?.mediaKey;
      if (!key) { if (u.status === 401 || u.status === 403) await skip("auth " + u.status, 3600); throw new Error("upload " + u.status + " " + JSON.stringify(uj).slice(0, 150)); }
      body.mediaKeys.push(key);
    }
    counted = true;
    const r = await fetch(`${base}/posts`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const d = await r.json().catch(() => ({}));
    pid = d?.id || null; RAW_S = d;
    if (r.status === 402) { // free_daily_cap (or trial_exhausted): no slot taken -> skip until the UTC day resets
      counted = false; why = "402 " + JSON.stringify(d).slice(0, 200);
      const nx = new Date(); nx.setUTCHours(24, 0, 0, 0);
      const exp = Math.floor((Date.parse(d?.resetsAt || "") || nx.getTime()) / 1000);
      if (exp - Date.now() / 1000 > 70) await skip("402 " + (d?.code || ""), 0, exp); else await skip("402", 70);
    } else if (r.status === 429) { counted = false; await skip("429", parseInt(r.headers.get("retry-after") || "600") || 600); why = "429"; }
    else if (r.status === 401 || r.status === 403) { counted = false; await skip("auth " + r.status, 3600); why = r.status + " " + JSON.stringify(d).slice(0, 200); }
    else if (r.status >= 400 || !pid) { if (r.status === 400 || r.status === 422) counted = false; why = `${r.status} ${JSON.stringify(d).slice(0, 250)}`; }
    else {
      let st = d.status, err = d.error;
      for (let i = 0; i < 4 && !["published", "failed", "handoff", "canceled", "cancelled"].includes(st); i++) {
        await new Promise((res) => setTimeout(res, 5000));
        try { const p0 = await (await fetch(`${base}/posts/${pid}`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); const p = p0?.post || p0; if (p?.status) { st = p.status; err = p.error; RAW_S = p; } } catch {} // GET answers {post:{...}}
      }
      if (st === "published") ok = true;
      else if (st === "failed") why = "failed " + String(err || "").slice(0, 250);
      else if (st === "handoff") { why = "handoff (no API path)"; await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null); }
      else { // still scheduled/publishing: cancel if possible, else it is going out -> assumed published (no duplicate via the next provider)
        const r3 = await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (r3 && r3.status < 300) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
      }
    }
  } catch (e) {
    why = why || String(e).slice(0, 300);
    if (isPreSendErr(why)) counted = false; // 2026-11-22: subrequest budget — the create call never left the Worker; do not burn a free-plan slot on an attempt that never happened
    if (counted && /timeout|abort/i.test(why)) { // the create call itself timed out: look for it before handing over (avoid a duplicate)
      try { const L = await (await fetch(`${base}/posts?limit=5`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); const hit = (L?.posts || []).find((p) => (p.postText || p.text || "").slice(0, 60) === text.slice(0, 60) && Date.now() - Date.parse(p.createdAt || p.publishedAt || 0) < 600e3); if (hit && hit.status !== "failed") { ok = true; pid = hit.id; why = "found after timeout " + hit.status; } } catch {}
    }
  }
  if (counted) await env.STATE.put(dayK, String(n + 1), { expirationTtl: 172800 }); // sday = ATTEMPTS that consumed a free-plan slot (drives SHAPELESS_DAILY) — see the counter note above the ?*stat handlers
  if (!ok) await env.STATE.put("serr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, cls: classifyFbErr(why), text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else { await env.STATE.put("sok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why, raw: JSON.stringify(RAW_S || null).slice(0, 900) }), { expirationTtl: 1209600 }); await bumpOkDay(env, "sokday:"); } // sokday = verified successes only
  return ok ? { ok: true, as: video && fbType === "reel" ? "post" : fbType } : false;
}

// ===== Hermoso (5th publisher, free, publishing costs no credits per hermoso.ai/docs/api; 60 writes/min). Facebook Page text/image/video/multi-photo.
// No Facebook story/reel. Media must be Hermoso-hosted: POST /v1/media?url=. Secret HERMOSO_KEY, vars HERMOSO_ON, HERMOSO_PAGE.
// KV: hskip (429 / auth / connector / 402 insufficient_credits), hok, herr, hday:<date> (count only, no cap).
async function hermosoPost(env, text, image = "", video = "", fbType = "post") {
  RAW_H = null; let hSent = false, hResp = false;
  if (env.HERMOSO_ON !== "true" || !env.HERMOSO_KEY) return false;
  if (fbType === "story") return false;
  if (fbType === "reel" && !video) return false;
  if (await env.STATE.get("hskip")) return false;
  const base = "https://app.hermoso.ai/v1", page = env.HERMOSO_PAGE || "1376897938841799";
  const A = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const skip = (v, ttl) => env.STATE.put("hskip", String(v).slice(0, 120), { expirationTtl: Math.max(60, ttl) });
  const fbRes = (p) => (p?.results || []).find((x) => x.channel === "facebook") || null;
  let ok = false, why = "", pid = null, hBudget = false;
  const errOf = async (r, d) => {
    const t = d?.error?.type || "", c = d?.error?.code || "";
    if (r.status === 429) await skip("429", parseInt(r.headers.get("retry-after") || "120") || 120);
    else if (r.status === 402 || t === "insufficient_credits") await skip("402 credits", 86400);
    else if (r.status === 401 || t === "connector_error" || t === "authentication_error") await skip("auth " + (d?.error?.connector || c || r.status), 3600);
    return `${r.status} ${t} ${c} ${String(d?.error?.message || JSON.stringify(d)).slice(0, 220)}`;
  };
  try {
    const body = { channels: ["facebook"], caption: text, targets: { pageId: page } };
    const media = video || image;
    if (media) {
      body.media = [];
      for (const one of video ? [video] : asList(image)) { // album = several images
        const u = await fetch(`${base}/media?url=${encodeURIComponent(one)}`, { method: "POST", headers: { ...A, "idempotency-key": crypto.randomUUID() }, signal: AbortSignal.timeout(90000) });
        const uj = await u.json().catch(() => ({}));
        if (!uj?.url) throw new Error("media " + (await errOf(u, uj)));
        body.media.push({ url: uj.url, type: video ? "video" : "image" });
      }
    }
    hSent = true;
    const r = await fetch(`${base}/posts`, { method: "POST", headers: { ...A, "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    hResp = true;
    const d = await r.json().catch(() => ({}));
    pid = d?.id || null;
    if (!r.ok || !pid) why = await errOf(r, d);
    else {
      let p = d, st = d.status;
      for (let i = 0; i < 6 && !["published", "partially_published", "failed", "indeterminate"].includes(st); i++) {
        await new Promise((res) => setTimeout(res, 5000));
        try { const q = await (await fetch(`${base}/posts/${pid}`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); if (q?.status) { p = q; st = q.status; } } catch {}
      }
      const fr = fbRes(p); RAW_H = p;
      if (fr && fr.ok === true) ok = true;
      else if (st === "published" && !fr) ok = true;
      else if (st === "failed" || (fr && fr.ok === false)) why = "failed " + String(fr?.error || p?.status_detail || "").slice(0, 250);
      else if (st === "indeterminate") { ok = true; why = "assumed (indeterminate)"; } // may have gone out: never risk a duplicate
      else { // still processing/scheduled: cancel if still scheduled, else assume it is going out
        const r3 = await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (r3 && r3.ok) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
      }
    }
  } catch (e) { why = why || String(e).slice(0, 300);
    if (isPreSendErr(why)) { hBudget = true; } // 2026-11-22 (Real Madrid FT 22:03:58Z): the subrequest budget threw BEFORE the POST was sent, but hSent was already true so the old code recorded a phantom publish and mcPublish set the mcft claim — the FT died with no retry. A pre-send error is provably unsent: never assume.
    else if (hSent && !hResp) { ok = true; why = "assumed (POST sent, no answer): " + why; }
  }
  const dk = "hday:" + new Date().toISOString().slice(0, 10);
  if (pid) await env.STATE.put(dk, String(parseInt((await env.STATE.get(dk)) || "0") + 1), { expirationTtl: 172800 }); // hday = pid-bearing ATTEMPTS (count only, no cap) — see the counter note above the ?*stat handlers
  if (!ok) await env.STATE.put("herr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, cls: classifyFbErr(why), text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else { await env.STATE.put("hok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why, raw: JSON.stringify(RAW_H || null).slice(0, 900) }), { expirationTtl: 1209600 }); await bumpOkDay(env, "hokday:"); } // hokday = verified successes only
  return hBudget ? "budget" : (ok ? { ok: true, as: video && fbType === "reel" ? "post" : fbType } : false);
}

// ===== live health of every publisher (read-only; used by GET /health -> kahwa-watchdog) =====
async function pubHealth(env) {
  const T = (ms) => AbortSignal.timeout(ms);
  const zid = env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a";
  // 2026-11-21: the 3 probes run IN PARALLEL with 2.5 s caps each (was sequential: Zernio-health 15 s, Shapeless 15 s, Hermoso channels 15 s + pages 20 s — one hung upstream stalled GET /health past the watchdog's 12 s cap). Probe logic unchanged, only sequencing + timeouts. 2.5 s (not 5 s): the watchdog re-reads /health after an 8 s wait when an issue is NEW, inside a 15 s publishers budget — a 5 s first read overflows it (5+8+5=18); 2.5 s fits (2.5+8+2.5=13). Healthy upstreams answer in <1 s from the worker (Zernio ~0.9 s, Buffer ~0.4 s measured live), so 2.5 s is still 2.5x+ headroom.
  const zP = (async () => { try { if (env.ZERNIO_KEY) { // live Meta token probe (does not disconnect anything)
    const r = await fetch(`https://zernio.com/api/v1/accounts/${zid}/health`, { signal: T(2500), headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } });
    const j = await r.json().catch(() => null);
    return { http: r.status, status: j?.status, tokenValid: j?.tokenStatus?.valid, needsRefresh: j?.tokenStatus?.needsRefresh, expiresIn: j?.tokenStatus?.expiresIn, canPost: j?.permissions?.canPost, missing: j?.permissions?.missingRequired, issues: (j?.issues || []).slice(0, 4).map((x) => String(x).slice(0, 200)), cls: classifyFbErr((j?.issues || []).join(" ")) };
  } else return { err: "no key" }; } catch (e) { return { err: String(e).slice(0, 200) }; } })();
  const sP = (async () => { try { if (env.SHAPELESS_KEY) {
    const r = await fetch("https://shapelessai.com/api/connections", { signal: T(2500), headers: { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "user-agent": "kahwa-goalbot" } });
    const j = await r.json().catch(() => null);
    const c = (j?.connections || []).find((x) => x.id === (env.SHAPELESS_CONN || "156f60a5-0199-483a-9dba-3d399b14c51d"));
    const rc = (Array.isArray(j?.reconnect) ? j.reconnect : []).some((x) => x?.id === c?.id || x?.platform === "facebook_page");
    const notConn = (j?.connect || []).some((x) => x?.platform === "facebook_page");
    return { http: r.status, conn: c ? { status: c.status, handle: c.handle } : null, reconnect: rc || notConn || (c && c.status !== "active"), err: r.ok ? null : JSON.stringify(j).slice(0, 150) };
  } else return { err: "no key" }; } catch (e) { return { err: String(e).slice(0, 200) }; } })();
  const hP = (async () => { try { if (env.HERMOSO_KEY) {
    const H = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "user-agent": "kahwa-goalbot" };
    const r = await fetch("https://app.hermoso.ai/v1/channels", { signal: T(2500), headers: H });
    const j = await r.json().catch(() => null);
    const f = (j?.data || []).find((x) => x.id === "facebook");
    const o = { http: r.status, fb: f ? { connected: f.connected, needs_reconnect: f.needs_reconnect, account: f.account } : null, err: r.ok ? null : JSON.stringify(j).slice(0, 150) };
    if (f?.connected) { // live Meta read through Hermoso's token (read budget, no credits)
      const p = await fetch("https://app.hermoso.ai/v1/tools/list_meta_pages", { method: "POST", signal: T(2500), headers: { ...H, "content-type": "application/json" }, body: "{}" });
      const pj = await p.json().catch(() => null);
      const pages = pj?.data?.pages || [];
      o.page = { http: p.status, found: pages.some((x) => x.id === (env.HERMOSO_PAGE || "1376897938841799")), err: p.ok ? null : String(pj?.error?.message || JSON.stringify(pj)).slice(0, 200) };
      o.cls = p.ok ? "" : classifyFbErr(o.page.err);
    }
    return o;
  } else return { err: "no key" }; } catch (e) { return { err: String(e).slice(0, 200) }; } })();
  const [zernioHealth, shapeless, hermoso] = await Promise.all([zP, sP, hP]);
  return { zernioHealth, shapeless, hermoso };
}

const COOLING = new Set();
async function coolMark(env, name, why) { // 429 / rate limit -> cool 1 h, doubled per repeat (max 6 h); cleared on the next success
  if (!/\b429\b|rate.?limit|too many requests/i.test(String(why || ""))) return;
  try { const n = Math.min(6, (+(await env.STATE.get("cooln:" + name)) || 0) + 1); COOLING.add(name);
    await env.STATE.put("cool:" + name, String(why).slice(0, 120), { expirationTtl: 3600 * Math.min(6, 2 ** (n - 1)) });
    await env.STATE.put("cooln:" + name, String(n), { expirationTtl: 86400 }); } catch {}
}
async function bufferPost0(env, text, image = "", video = "", fbType = "post") {
  if (env.BUFFER_ON !== "true" || !env.BUFFER_KEY) return false;
  if (await env.STATE.get("bskip")) return false; // Buffer/Facebook daily limit hit today -> straight to Make until 00:00 UTC
  const day = "bday:" + new Date().toISOString().slice(0, 10);
  const n = parseInt((await env.STATE.get(day)) || "0");
  if (n >= parseInt(env.BUFFER_DAILY || "230")) return false; // free API: 250 req/24h
  const assets = video ? [{ video: { url: video } }] : asList(image).map((u) => ({ image: { url: u } })); // album = several images
  const query = `mutation P($i: CreatePostInput!) { createPost(input: $i) { ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }`;
  const input = { text, channelId: env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0", schedulingType: "automatic", mode: "shareNow", metadata: { facebook: { type: fbType } }, assets };
  let ok = false, why = "", bResp = false, bBudget = false;
  try {
    const r = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(40000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query, variables: { i: input } }) });
    bResp = true;
    const d = await r.json().catch(() => null);
    const post = d?.data?.createPost?.post;
    ok = !!post && post.status !== "error";
    if (!ok) why = `${r.status} ${JSON.stringify(d?.errors || d?.data?.createPost || d).slice(0, 300)}`;
    if (!ok) await coolMark(env, "buffer", why);
    if (ok && post.id && post.status !== "sent") { // user rule 2026-10-27: any Buffer refusal -> Make. Re-check once: Facebook-side refusals show up as status error a few seconds later
      await new Promise((res) => setTimeout(res, 6000));
      try {
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: `query { post(input:{id:${JSON.stringify(post.id)}}) { status error { message } } }` }) });
        const p2 = (await r2.json().catch(() => null))?.data?.post;
        if (p2 && /error|fail/i.test(p2.status || "")) { ok = false; why = "async " + JSON.stringify(p2.error || p2).slice(0, 300); }
      } catch {}
    }
  } catch (e) { why = String(e).slice(0, 300);
    if (!bResp) { if (isPreSendErr(why)) { bBudget = true; } // 2026-11-22: subrequest budget — the createPost never left the Worker; skip the lookup entirely (it would throw too and phantom-assume a publish that never happened)
      else { // createPost sent, no answer: look it up (it may be out already)
      try {
        const q = `query { posts(first: 8, input:{organizationId:"6adf23d9fdbdc81be0f3a049", filter:{channelIds:[${JSON.stringify(input.channelId)}]}, sort:[{field: dueAt, direction: desc}]}) { edges { node { id status text createdAt } } } }`;
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(12000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: q }) });
        const E = (await r2.json())?.data?.posts?.edges;
        if (!E) throw new Error("no list");
        const hit = E.map((x) => x.node).find((p) => String(p.text || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || 0) < 900e3);
        if (hit && !/error|fail/i.test(hit.status || "")) { ok = true; why = "found after timeout " + hit.status; }
      } catch { ok = true; why = "assumed (no response, lookup failed): " + why; }
      } // close the else (pre-send skips the lookup above)
    }
  }
  if (!ok && /maximum number of posts/i.test(why)) { // skip Buffer until next 00:00 UTC
    const nx = new Date(); nx.setUTCHours(24, 0, 0, 0);
    const exp = Math.floor(nx.getTime() / 1000);
    await env.STATE.put("bskip", why.slice(0, 200), exp - Date.now() / 1000 > 70 ? { expiration: exp } : { expirationTtl: 70 });
  }
  if (!bBudget) await env.STATE.put(day, String(n + 1), { expirationTtl: 172800 }); // bday = ATTEMPTS (drives BUFFER_DAILY) — see the counter note above the ?*stat handlers; a budget failure never reached Buffer, so it must not burn the daily cap
  if (!ok) await env.STATE.put("berr", JSON.stringify({ t: new Date().toISOString(), why, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else { await env.STATE.put("bok", new Date().toISOString(), { expirationTtl: 1209600 }); await bumpOkDay(env, "bokday:"); } // bokday = verified successes only
  return bBudget ? "budget" : ok;
}
// ===== Extras via ESPN public API + Arabic Wikipedia: fixtures, lineups, standings, top scorers, on this day =====
Object.assign(TEAMS, { "Angers": "أنجيه", "Le Mans": "لومان", "Troyes": "تروا", "Lorient": "لوريان", "Lille": "ليل", "Toulouse": "تولوز", "Strasbourg": "ستراسبورغ", "Lens": "لانس", "Nantes": "نانت", "Brest": "بريست", "Metz": "ميتز", "Nice": "نيس", "Lyon": "ليون", "AS Monaco": "موناكو", "Stade Rennais": "رين", "AJ Auxerre": "أوكسير", "Le Havre AC": "لوهافر", "TSG Hoffenheim": "هوفنهايم", "SC Freiburg": "فرايبورغ", "AFC Bournemouth": "بورنموث", "Internazionale": "إنتر ميلان", "Brighton & Hove Albion": "برايتون" });
const ESPN_LG = [
  { k: "alg", ar: "الرابطة المحترفة الأولى", src: "tsdb", dom: 1 }, { k: "caf.champions", ar: "دوري أبطال إفريقيا" }, { k: "caf.confed", ar: "كأس الكونفدرالية الإفريقية" }, { k: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا" }, // owner 2026-11-14: lineups for the detailed AFCON-qualifier matches (Algeria-Togo etc.)
  { k: "eng.1", ar: "الدوري الإنجليزي", dom: 1 }, { k: "esp.1", ar: "الدوري الإسباني", dom: 1 }, { k: "ita.1", ar: "الدوري الإيطالي", dom: 1 },
  { k: "ger.1", ar: "الدوري الألماني", dom: 1 }, { k: "fra.1", ar: "الدوري الفرنسي", dom: 1 },
  { k: "uefa.champions", ar: "دوري أبطال أوروبا" }, { k: "uefa.europa", ar: "الدوري الأوروبي" }, { k: "afc.champions", ar: "دوري أبطال آسيا للنخبة" },   { k: "uefa.nations", ar: "دوري الأمم الأوروبية" },
  { k: "sau.1", ar: "الدوري السعودي", src: "fotmob", dom: 1 },
  { k: "egy.1", ar: "الدوري المصري", src: "fotmob", dom: 1 }, // 2026-11-21 (Egypt wiring, Momo: both-big only): FotMob-only, ESPN dead, no actor — goals/FTs via fmLiveRecs + fmFinishedRecs, KOs via the FotMob loop in kickoffTick
  { k: "bra.1", ar: "الدوري البرازيلي", dom: 1 },
  { k: "arg.1", ar: "الدوري الأرجنتيني", dom: 1 },
];
const DAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MON_DZ = ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const MON_WIKI = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const hhmm = (iso, off) => { const d = new Date(Date.parse(iso) + off * 3600000); return d.toISOString().slice(11, 16); };
const times3 = (iso) => `🕘 الجزائر ${hhmm(iso, 1)} | غرينتش ${hhmm(iso, 0)} | السعودية ${hhmm(iso, 3)}`;
const koDtLine = (d = new Date()) => { const al = new Date(d.getTime() + 3600000); return `${DAYS_AR[al.getUTCDay()]} ${al.getUTCDate()} ${MON_DZ[al.getUTCMonth()]} ${al.getUTCFullYear()}`; };
const popular = (n) => bigTeam(n) || isPopTeam(n); // audit 2026-10-28: was substring list ("atletico" -> Atlético Pinatarense/Tordesillas, "roma" -> Romania, "inter" -> Inter Miami, "paris" -> Paris FC)
const goalsAr = (n) => n === 1 ? "هدف" : n === 2 ? "هدفان" : n <= 10 ? `${n} أهداف` : `${n} هدفًا`;
const TAIL = "#كرة_القدم #كورة #Football #Kahwa_sports"; // legacy tail; tagify() rewrites it to the standard set
// Hashtag rule v2 (user approved 2026-10-28) = tgChoose() in the HASHTAG METHOD v2 block below. The STD_TAGS line is the OLD rule
// (2026-10-27), used only when env TAGS_V2=false.
const STD_TAGS = ["#كرة_القدم", "#football", "#رياضة", "#sport"], BRAND_TAG = "#مع_قهوة_سبور";
const GENERIC_TAGS = new Set(["#كرة_القدم", "#كورة", "#football", "#رياضة", "#sport", "#kahwa_sports", "#kahwasports", "#مع_قهوة_سبور", "#قهوة_سبور"]);
// ===== REACH GUARD (reach audit 2026-10-28) =====
// Meta Content Distribution Guidelines: posts that EXPLICITLY ask for comments/reactions/votes/shares/tags are demoted
// (transparency.meta.com/features/approach-to-ranking/content-distribution-guidelines/engagement-bait). User rule 2026-10-28: no engagement bait.
// Meta for Creators 2025-07-14: captions with no links perform best (+ Page link-post limit 2/month, facebook.com/help/1929252614431792).
// reachClean(text): drops bait sentences (genuine questions kept) + bare URLs; idempotent; never throws. Switch: REACH_GUARD=false.
let REACH_ON = true; // set per invocation by wrapState(env) from REACH_GUARD
const RG_BAIT = new RegExp([
  "(?:اكتب|اكتبي|اكتبوا|اكتبوه|اكتبوها|ضع|ضعوا|اترك|اتركوا|شارك|شاركنا|شاركونا|شاركوا|قل|قولوا)\\s*(?:لنا\\s*)?(?:\\S+\\s+){0,3}?(?:في|ب|بـ|ف)\\s*(?:ال)?تعليق(?:ات)?",
  "(?:في|ب|بـ)\\s*التعليقات\\s*(?:👇|[.!؟،]|$)",
  "علّ?قوا\\s*(?:ب|👇)|علّ?ق\\s+(?:بكلمة|بـ|برقم|بإيموجي)",
  "(?:صوّ?ت|صوّ?توا|صوتي)\\s*(?:بتفاعل|بالتفاعل|بال?لايك|بالقلب|بالريأكت)",
  "(?:تفاعل|تفاعلوا)\\s*(?:ب|بـ)\\s*(?:👍|❤️|😮|😂|😢|😡|لايك|قلب)",
  "(?:👍|❤️|❤|😮|😂|😢|😡|🔥)\\s*(?:=|ل|لـ|إذا|اذا)\\s*\\S+(?:\\s+(?:👍|❤️|❤|😮|😂|😢|😡|🔥)\\s*(?:=|ل|لـ)?\\s*\\S+)+",
  "(?:اكتب|اكتبوا|اكتبي)\\s+(?:توقع|رأي|اختيار|تشكيل|إجابت|اجابت)\\S*(?:\\s+\\S+){0,6}?\\s*👇",
  "^\\s*(?:(?:👍|❤️|❤|😮|😂|😢|😡)\\s*[\\u0600-\\u06FF]+\\s*){2,}$",
  "(?:اعمل|اعملوا|ضع|ضعوا|اضغط|اضغطوا|دوس)\\s*(?:على\\s*)?(?:لايك|إعجاب|اعجاب|القلب|like)",
  "(?:شارك|شاركوا|انشر|انشروا)\\s*(?:ال)?(?:منشور|فيديو|بوست|الصورة|هذا)(?:\\s+\\S+){0,3}",
  "(?:منشن|تاق|تاغ|اعمل\\s+تاق|اذكر|اذكروا)\\s*(?:ل|لـ)?\\s*(?:صاحبك|صديقك|أصدقائك|اصدقائك|صحابك|خويك)",
  "\\b(?:tag|mention)\\s+a\\s+friend\\b|\\blike\\s+(?:if|for)\\b|\\bshare\\s+if\\b|\\bcomment\\s+(?:below|yes|with)\\b|\\btype\\s+yes\\b",
].map((p) => `(?:${p})`).join("|"), "iu");
const RG_BAIT_G = new RegExp(RG_BAIT.source, "giu");
const RG_URL = /(?:https?:\/\/|www\.)\S+/giu;
function hasBait(t) { return !!t && RG_BAIT.test(String(t)); }
function rgLine(line) {
  if (!RG_BAIT.test(line)) return line;
  const keep = [];
  for (const s of line.match(/[^.!؟?،\n]*[.!؟?،]?/gu) || []) {
    if (!s.trim()) continue;
    if (!RG_BAIT.test(s)) keep.push(s);
    else if (s.length > 90) keep.push(s.replace(RG_BAIT_G, ""));
  }
  return keep.join("").replace(/^[\s،,\-—|•]+|[\s،,\-—|•]+$/gu, "").replace(/\s{2,}/g, " ").trim();
}
function reachClean(text, env) {
  if (!text || (env && env.REACH_GUARD === "false")) return text;
  try {
    const out = [];
    for (const l of String(text).split("\n")) {
      let n = rgLine(l);
      if (RG_URL.test(n)) { RG_URL.lastIndex = 0; const n2 = n.replace(RG_URL, "").replace(/[\s:—\-–|•(]+$/u, ""); n = /[\u0600-\u06FF\w#]/u.test(n2) ? n2 : ""; if (!n) continue; }
      RG_URL.lastIndex = 0;
      if (n.trim() || !l.trim()) out.push(n);
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  } catch { return text; }
}
// ===== /REACH GUARD =====
// ===== HASHTAG METHOD v2 (user approved 2026-10-28; research work/hashtag-research-2026-10-28/) =====
// JS port of work/hashtag-research-2026-10-28/lib/kahwa_tags.py (parity fixtures: test_tags.mjs). 2-4 specific tags:
// competition/event/label (Arabic) -> official Latin tag (allowlist only, posts only) -> team/player -> #مع_قهوة_سبور last.
// #كرة_القدم/#football only as an alternating filler when < 2 specific tags. #رياضة #sport retired. Reels <= 3, stories 0.
// One spelling per key (tgNorm unifies Arabic orthographic variants). Never the identical set twice in a row (per isolate).
// Dictionary = DATA: KV tags:dict (written only by POST /tags from the GitHub updater, validated here again; tags:lkg kept),
// loaded at most every 10 min per isolate (tagsLoad); invalid/missing -> embedded TAGS_SEED. Switch: TAGS_V2=false -> old rule.
const TG_SCHEMA = "kahwa-tags/1", TG_BRAND = "#مع_قهوة_سبور";
const TG_CAPS = { post: 4, reel: 3, story: 0 };
const TG_GENERIC = ["#كرة_القدم", "#football"];
const TG_LATIN_ALLOW = ["#UCL", "#UWCL", "#CarabaoCup", "#LALIGAEASPORTS", "#TotalEnergiesCAFCL", "#TotalEnergiesCAFCC", "#ballondor", "#football"]; // code change only
const TG_LATIN_L = new Set(TG_LATIN_ALLOW.map((t) => t.toLowerCase()));
const TG_DROP = ["#رياضة", "#sport", "#كورة", "#قهوة_سبور", "#نشرة_قهوة_سبور", "#Kahwa_sports", "#kahwasports", "#التشكيلة_الرسمية", "#Football", "#كرة", "#الكرة"];
const TG_BANNED = /إسرائيل|اسرائيل|اسراييل|إسراييل|الإمارات|الامارات|إماراتي|اماراتي|روشن|السعودي_?للمحترفين|explore|fyp|viral|trending|like4like|likeforlike|followme|tagsforlikes|reels|fbreels|foryou/i;
const TG_EVENT_WORDS = ["قرعة", "نهائي", "نصف_نهائي", "السوبر", "الكلاسيكو", "ديربي", "القمة", "حفل", "الميركاتو"];
const TG_TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const TG_NONWORD = /[^0-9A-Za-z\u0621-\u064A\u0660-\u0669]+/g;
const TG_MAP = { "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي" };
const TAGS_SEED = {"schema":"kahwa-tags/1","version":1,"updated":"2026-10-28T10:30:00Z","source":"seed (research 2026-10-28)","brand":"#مع_قهوة_سبور","caps":{"post":4,"reel":3,"story":0},"generic":["#كرة_القدم","#football"],"drop":["#رياضة","#sport","#كورة","#قهوة_سبور","#نشرة_قهوة_سبور","#Kahwa_sports","#kahwasports","#التشكيلة_الرسمية","#Football","#كرة","#الكرة"],"comps":{"ucl":{"tag":"#دوري_أبطال_أوروبا","names":["دوري أبطال أوروبا"],"official":"#UCL"},"uwcl":{"tag":"#دوري_أبطال_أوروبا_للسيدات","names":["دوري أبطال أوروبا للسيدات"],"official":"#UWCL"},"uel":{"tag":"#الدوري_الأوروبي","names":["الدوري الأوروبي"]},"uecl":{"tag":"#دوري_المؤتمر_الأوروبي","names":["دوري المؤتمر الأوروبي"]},"epl":{"tag":"#الدوري_الإنجليزي_الممتاز","names":["الدوري الإنجليزي الممتاز","الدوري الإنجليزي","البريميرليغ"]},"carabao":{"tag":"#كأس_الرابطة_الإنجليزية","names":["كأس الرابطة الإنجليزية","كأس كاراباو"],"official":"#CarabaoCup"},"fa_cup":{"tag":"#كأس_الاتحاد_الإنجليزي","names":["كأس الاتحاد الإنجليزي"]},"laliga":{"tag":"#الدوري_الإسباني","names":["الدوري الإسباني","الليغا","الليجا"],"official":"#LALIGAEASPORTS"},"copa_del_rey":{"tag":"#كأس_ملك_إسبانيا","names":["كأس ملك إسبانيا"]},"serie_a":{"tag":"#الدوري_الإيطالي","names":["الدوري الإيطالي"]},"coppa":{"tag":"#كأس_إيطاليا","names":["كأس إيطاليا"]},"bundesliga":{"tag":"#الدوري_الألماني","names":["الدوري الألماني","البوندسليغا"]},"dfb":{"tag":"#كأس_ألمانيا","names":["كأس ألمانيا"]},"ligue1":{"tag":"#الدوري_الفرنسي","names":["الدوري الفرنسي"]},"cdf":{"tag":"#كأس_فرنسا","names":["كأس فرنسا"]},"caf_cl":{"tag":"#دوري_أبطال_أفريقيا","names":["دوري أبطال أفريقيا"],"official":"#TotalEnergiesCAFCL"},"caf_cc":{"tag":"#كأس_الكونفدرالية_الأفريقية","names":["كأس الكونفدرالية الأفريقية","كأس الكونفدرالية","الكونفدرالية الأفريقية","كأس الكونفيدرالية"],"official":"#TotalEnergiesCAFCC"},"afcon":{"tag":"#كأس_أمم_أفريقيا","names":["كأس أمم أفريقيا"]},"afcon_q":{"tag":"#تصفيات_كأس_أمم_أفريقيا","names":["تصفيات كأس أمم أفريقيا"]},"wc":{"tag":"#كأس_العالم","names":["كأس العالم"]},"wc_q":{"tag":"#تصفيات_كأس_العالم","names":["تصفيات كأس العالم"]},"club_wc":{"tag":"#كأس_العالم_للأندية","names":["كأس العالم للأندية"]},"asian_cup":{"tag":"#كأس_آسيا","names":["كأس آسيا"]},"acl":{"tag":"#دوري_أبطال_آسيا","names":["دوري أبطال آسيا","دوري أبطال آسيا للنخبة"]},"arab_cup":{"tag":"#كأس_العرب","names":["كأس العرب"]},"nations_league":{"tag":"#دوري_الأمم_الأوروبية","names":["دوري الأمم الأوروبية"]},"concacaf_nations":{"tag":"#دوري_أمم_الكونكاكاف","names":["دوري أمم الكونكاكاف"]},"concacaf_gold":{"tag":"#الكأس_الذهبية","names":["الكأس الذهبية","كأس الكونكاكاف الذهبية"]},"algeria_l1":{"tag":"#الرابطة_المحترفة_الأولى","names":["الرابطة المحترفة الأولى","الدوري الجزائري"]},"algeria_cup":{"tag":"#كأس_الجزائر","names":["كأس الجزائر"]},"egypt_league":{"tag":"#الدوري_المصري","names":["الدوري المصري"]},"saudi_league":{"tag":"#الدوري_السعودي","names":["الدوري السعودي"]},"morocco_league":{"tag":"#الدوري_المغربي","names":["الدوري المغربي","البطولة الاحترافية"]},"tunisia_league":{"tag":"#الدوري_التونسي","names":["الدوري التونسي"]},"ballon_dor":{"tag":"#الكرة_الذهبية","names":["الكرة الذهبية","جائزة الكرة الذهبية"],"official":"#ballondor"}},"entities":{"#ريال_مدريد":{"type":"club","names":["ريال مدريد"]},"#برشلونة":{"type":"club","names":["برشلونة"],"detect":true},"#أتلتيكو_مدريد":{"type":"club","names":["أتلتيكو مدريد"]},"#مانشستر_سيتي":{"type":"club","names":["مانشستر سيتي"]},"#مانشستر_يونايتد":{"type":"club","names":["مانشستر يونايتد"]},"#ليفربول":{"type":"club","names":["ليفربول"],"detect":true},"#أرسنال":{"type":"club","names":["أرسنال"],"detect":true},"#تشيلسي":{"type":"club","names":["تشيلسي"],"detect":true},"#توتنهام":{"type":"club","names":["توتنهام"],"detect":true},"#نيوكاسل_يونايتد":{"type":"club","names":["نيوكاسل يونايتد"]},"#أستون_فيلا":{"type":"club","names":["أستون فيلا"]},"#بايرن_ميونخ":{"type":"club","names":["بايرن ميونخ"]},"#بوروسيا_دورتموند":{"type":"club","names":["بوروسيا دورتموند","دورتموند"]},"#باير_ليفركوزن":{"type":"club","names":["باير ليفركوزن","ليفركوزن"]},"#باريس_سان_جيرمان":{"type":"club","names":["باريس سان جيرمان"]},"#مارسيليا":{"type":"club","names":["مارسيليا"],"detect":true},"#موناكو":{"type":"club","names":["موناكو"],"detect":true},"#ليون":{"type":"club","names":["ليون"],"detect":false},"#يوفنتوس":{"type":"club","names":["يوفنتوس"],"detect":true},"#إنتر_ميلان":{"type":"club","names":["إنتر ميلان"]},"#ميلان":{"type":"club","names":["ميلان"],"detect":true},"#نابولي":{"type":"club","names":["نابولي"],"detect":true},"#روما":{"type":"club","names":["روما"],"detect":false},"#أتالانتا":{"type":"club","names":["أتالانتا"],"detect":true},"#بنفيكا":{"type":"club","names":["بنفيكا"],"detect":true},"#بورتو":{"type":"club","names":["بورتو"],"detect":true},"#سبورتينغ_لشبونة":{"type":"club","names":["سبورتينغ لشبونة"]},"#غلطة_سراي":{"type":"club","names":["غلطة سراي"]},"#فنربخشة":{"type":"club","names":["فنربخشة"],"detect":true},"#الأهلي":{"type":"club","names":["الأهلي","الأهلي المصري"],"detect":false},"#الزمالك":{"type":"club","names":["الزمالك"],"detect":true},"#بيراميدز":{"type":"club","names":["بيراميدز"],"detect":true},"#الترجي":{"type":"club","names":["الترجي","الترجي التونسي"],"detect":true},"#النادي_الصفاقسي":{"type":"club","names":["النادي الصفاقسي"]},"#النادي_الإفريقي":{"type":"club","names":["النادي الإفريقي"]},"#الوداد":{"type":"club","names":["الوداد","الوداد الرياضي"],"detect":false},"#الرجاء":{"type":"club","names":["الرجاء","الرجاء الرياضي"],"detect":false},"#الجيش_الملكي":{"type":"club","names":["الجيش الملكي"]},"#نهضة_بركان":{"type":"club","names":["نهضة بركان"]},"#مولودية_الجزائر":{"type":"club","names":["مولودية الجزائر"]},"#شباب_بلوزداد":{"type":"club","names":["شباب بلوزداد"]},"#اتحاد_العاصمة":{"type":"club","names":["اتحاد العاصمة"]},"#شبيبة_القبائل":{"type":"club","names":["شبيبة القبائل"]},"#وفاق_سطيف":{"type":"club","names":["وفاق سطيف"]},"#ماميلودي_صنداونز":{"type":"club","names":["ماميلودي صنداونز"]},"#الهلال":{"type":"club","names":["الهلال","الهلال السعودي"],"detect":false},"#النصر":{"type":"club","names":["النصر","النصر السعودي"],"detect":false},"#الاتحاد":{"type":"club","names":["الاتحاد","الاتحاد السعودي"],"detect":false},"#المنتخب_الجزائري":{"type":"nat","names":["المنتخب الجزائري","منتخب الجزائر","الخضر"]},"#المنتخب_المغربي":{"type":"nat","names":["المنتخب المغربي","منتخب المغرب","أسود الأطلس"]},"#منتخب_مصر":{"type":"nat","names":["منتخب مصر","المنتخب المصري","الفراعنة"]},"#المنتخب_التونسي":{"type":"nat","names":["المنتخب التونسي","منتخب تونس","نسور قرطاج"]},"#المنتخب_السعودي":{"type":"nat","names":["المنتخب السعودي","منتخب السعودية","الأخضر السعودي"]},"#منتخب_قطر":{"type":"nat","names":["منتخب قطر","المنتخب القطري"]},"#منتخب_العراق":{"type":"nat","names":["منتخب العراق","المنتخب العراقي"]},"#منتخب_الأردن":{"type":"nat","names":["منتخب الأردن","المنتخب الأردني","النشامى"]},"#منتخب_السنغال":{"type":"nat","names":["منتخب السنغال"]},"#منتخب_فرنسا":{"type":"nat","names":["منتخب فرنسا"]},"#منتخب_إسبانيا":{"type":"nat","names":["منتخب إسبانيا"]},"#منتخب_الأرجنتين":{"type":"nat","names":["منتخب الأرجنتين"]},"#منتخب_البرازيل":{"type":"nat","names":["منتخب البرازيل"]},"#منتخب_البرتغال":{"type":"nat","names":["منتخب البرتغال"]},"#منتخب_ألمانيا":{"type":"nat","names":["منتخب ألمانيا"]},"#منتخب_إنجلترا":{"type":"nat","names":["منتخب إنجلترا"]},"#محمد_صلاح":{"type":"player","names":["محمد صلاح"]},"#مبابي":{"type":"player","names":["كيليان مبابي","مبابي"]},"#هاري_كين":{"type":"player","names":["هاري كين"]},"#لامين_يامال":{"type":"player","names":["لامين يامال"]},"#ميسي":{"type":"player","names":["ليونيل ميسي","ميسي"]},"#كريستيانو_رونالدو":{"type":"player","names":["كريستيانو رونالدو","رونالدو"]},"#رياض_محرز":{"type":"player","names":["رياض محرز","محرز"]},"#ديمبيلي":{"type":"player","names":["عثمان ديمبيلي","ديمبيلي"]},"#هالاند":{"type":"player","names":["إيرلينغ هالاند","هالاند"]},"#فينيسيوس":{"type":"player","names":["فينيسيوس جونيور","فينيسيوس"]},"#أشرف_حكيمي":{"type":"player","names":["أشرف حكيمي","حكيمي"]},"#بنزيما":{"type":"player","names":["كريم بنزيما","بنزيما"]},"#جود_بيلينغهام":{"type":"player","names":["جود بيلينغهام","بيلينغهام"]},"#رافينيا":{"type":"player","names":["رافينيا"]},"#عمر_مرموش":{"type":"player","names":["عمر مرموش","مرموش"]},"#ياسين_بونو":{"type":"player","names":["ياسين بونو","بونو"]},"#الكلاسيكو":{"type":"event","names":["الكلاسيكو"],"detect":true},"#ديربي_مدريد":{"type":"event","names":["ديربي مدريد"],"detect":true},"#ديربي_مانشستر":{"type":"event","names":["ديربي مانشستر"],"detect":true},"#القمة":{"type":"event","names":["قمة الأهلي والزمالك"],"detect":false},"#ديربي_العاصمة":{"type":"event","names":["ديربي العاصمة"],"detect":true},"#الميركاتو":{"type":"event","names":["الميركاتو"],"detect":true},"#في_مثل_هذا_اليوم":{"type":"label","names":["في مثل هذا اليوم"]},"#مباريات_اليوم":{"type":"label","names":["مباريات اليوم"]},"#نتائج_الأمس":{"type":"label","names":["نتائج الأمس"]},"#نتائج_الليلة":{"type":"label","names":["نتائج الليلة"]},"#أخبار_الكرة":{"type":"label","names":["أخبار الكرة"]},"#ترتيب_الدوري":{"type":"label","names":["ترتيب الدوري"]},"#ترتيب_الهدافين":{"type":"label","names":["ترتيب الهدافين"]},"#قرعة":{"type":"label","names":["قرعة"]},"#أبطال_الأسبوع":{"type":"label","names":["أبطال الأسبوع"]}},"events":[],"hot":{}};
let TAGS_DIC = TAGS_SEED, TAGS_AT = 0, TAGS_SRC = "seed", TAGS_LAST = null, TAGS_LAST_BODY = "", TAGS_V2_ON = true;
function tgNorm(s) {
  s = String(s == null ? "" : s).replace(/#/g, " ").replace(TG_TASHKEEL, "").replace(/[أإآٱةىؤئ]/g, (c) => TG_MAP[c]);
  return s.replace(TG_NONWORD, "_").replace(/^_+|_+$/g, "").toLowerCase();
}
const tgIsLatin = (t) => /[A-Za-z]/.test(t || "");
const tgLatinOk = (t) => TG_LATIN_L.has(String(t || "").toLowerCase());
function tgH2(s) { let n = 0; for (const ch of String(s)) n += ch.codePointAt(0); return n % 2; }
function tgIso(ms) { return new Date(ms == null ? Date.now() : ms).toISOString().replace(/\.\d{3}Z$/, "Z"); }
function tgIndex(dic, nowMs) {
  const now = tgIso(nowMs), idx = new Map(), official = {}, names = [], hot = dic.hot || {};
  const add = (tag, cls, nms, det) => { const k = tgNorm(tag); if (!idx.has(k)) idx.set(k, [tag, cls]); for (const n of nms || []) { const kn = tgNorm(n); if (!idx.has(kn)) idx.set(kn, [tag, cls]); if (det(n)) names.push([kn, tag, cls]); } };
  for (const c of Object.values(dic.comps || {})) { add(c.tag, "comp", c.names || [], () => true); if (c.official && tgLatinOk(c.official)) official[c.tag] = c.official; }
  for (const [tag, e] of Object.entries(dic.entities || {})) {
    const typ = e.type || "club", cls = typ === "label" ? "label" : typ === "event" ? "event" : typ;
    add(tag, cls, e.names || [], (n) => { if (e.detect === false) return false; if (typ === "player" || typ === "auto") return ((hot[tag] || {}).until || "") > now; if (typ === "label") return false; return !!e.detect || tgNorm(n).split("_").length >= 2; });
  }
  for (const ev of dic.events || []) if ((ev.until || "") > now) add(ev.tag, "event", ev.names || [], () => true);
  names.sort((a, b) => b[0].length - a[0].length);
  return { idx, official, names };
}
function tgEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function tgDetect(body, names) {
  const nb = "_" + tgNorm(body) + "_", taken = [], hits = [];
  for (const [key, tag, cls] of names) {
    const alts = [key]; if (key.startsWith("ال")) alts.push("لل" + key.slice(2));
    for (const k of alts) for (const m of nb.matchAll(new RegExp("(?<=_)(?:[وف]?[بلك]?)" + tgEsc(k) + "(?=_)", "g"))) {
      const a = m.index, b = m.index + m[0].length;
      if (taken.some(([x, y]) => a < y && x < b)) continue;
      taken.push([a, b]); hits.push([a, tag, cls]);
    }
  }
  hits.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0));
  const out = []; for (const [, tag, cls] of hits) if (!out.some((o) => o[0] === tag)) out.push([tag, cls]);
  return out;
}
function tgSplit(message) {
  const lines = String(message || "").replace(/\s+$/, "").split("\n"), tags = [];
  while (lines.length) { const l = lines[lines.length - 1].trim(); if (l === "") { lines.pop(); continue; } if (/^(?:#[^\s#]+\s*)+$/u.test(l)) { tags.unshift(...l.split(/\s+/)); lines.pop(); continue; } break; }
  return [lines.join("\n").replace(/\s+$/, ""), tags];
}
const TG_A = ["label", "event", "comp"], TG_C = ["club", "nat", "player", "auto"];
function tgChoose(body, tags, kind = "post", dic = TAGS_DIC || tgMinimal(), last = null, nowMs) {
  const caps = { ...TG_CAPS }; for (const [k, v] of Object.entries(dic.caps || {})) if (k in TG_CAPS) caps[k] = Math.min(v, TG_CAPS[k]);
  const cap = kind in caps ? caps[kind] : caps.post; if (cap <= 0) return [];
  const { idx, official, names } = tgIndex(dic, nowMs);
  const drop = new Set([...TG_DROP, ...(dic.drop || [])].map(tgNorm)); drop.add(tgNorm(TG_BRAND));
  let generic = (dic.generic || TG_GENERIC).filter((g) => TG_GENERIC.includes(g)); if (!generic.length) generic = [...TG_GENERIC];
  const genKeys = new Set(TG_GENERIC.map(tgNorm)), spec = [], seen = new Set();
  for (let t of tags || []) {
    t = String(t).trim().replace(/_+$/, ""); if (t.length < 2 || !t.startsWith("#")) continue;
    const k = tgNorm(t); if (!k || drop.has(k) || genKeys.has(k) || TG_BANNED.test(t) || tgIsLatin(t)) continue;
    const [tag, cls] = idx.get(k) || [t, "other"]; if (seen.has(tgNorm(tag))) continue;
    seen.add(tgNorm(tag)); spec.push([tag, cls]);
  }
  if (spec.length < 2) for (const [tag, cls] of tgDetect(body, names)) if (!seen.has(tgNorm(tag))) { seen.add(tgNorm(tag)); spec.push([tag, cls]); }
  const compKeys = [...new Set([...idx.entries()].filter(([, v]) => v[1] === "comp").map(([k]) => k))].sort((a, b) => b.length - a.length);
  for (let i = spec.length - 1; i >= 0; i--) { // an event that embeds a competition brings that competition
    const [tag, cls] = spec[i]; if (cls !== "event") continue;
    const ne = "_" + tgNorm(tag) + "_", k = compKeys.find((k) => ne.includes("_" + k + "_") && k !== tgNorm(tag));
    if (k && !seen.has(tgNorm(idx.get(k)[0]))) { seen.add(tgNorm(idx.get(k)[0])); spec.splice(i + 1, 0, [idx.get(k)[0], "comp"]); }
  }
  const A = spec.filter((x) => TG_A.includes(x[1])), C = spec.filter((x) => TG_C.includes(x[1])), O = spec.filter((x) => !TG_A.includes(x[1]) && !TG_C.includes(x[1]));
  const firstComp = (A.find((x) => x[1] === "comp") || [])[0];
  const B = firstComp && kind === "post" ? official[firstComp] : null, Bx = B ? [[B, "official"]] : [];
  const lab2 = A.length && A[0][1] === "label" ? A.slice(1, 2) : [], room = cap - 1;
  const prio = [...A.slice(0, 1), ...Bx, ...lab2, ...C.slice(0, 1), ...A.slice(1).filter((x) => !lab2.includes(x)), ...C.slice(1), ...O];
  const pick = prio.slice(0, room);
  const fc = A.findIndex((x) => x[1] === "comp"), seq = fc >= 0 ? [...A.slice(0, fc + 1), ...Bx, ...A.slice(fc + 1)] : A;
  let out = [...seq, ...C, ...O].filter((x) => pick.includes(x)).map((x) => x[0]);
  const nspec = out.filter((t) => t !== B).length;
  if (nspec < 2 && out.length < room) out.push(generic[tgH2(body) % generic.length]);
  if (last && JSON.stringify(out) === JSON.stringify(last.filter((t) => t !== TG_BRAND))) {
    if (B && out.includes(B)) out = out.filter((t) => t !== B);
    else if (generic.some((g) => out.includes(g))) { const g = generic.find((x) => out.includes(x)); out[out.indexOf(g)] = generic[(generic.indexOf(g) + 1) % generic.length]; }
    else if (out.length > 1) out.pop();
    else if (out.length < room) out.push(generic[tgH2(body) % generic.length]);
    else out = [generic[tgH2(body) % generic.length]];
  }
  return [...out, TG_BRAND];
}
function tgRetag(message, kind = "post", extra = [], dic, last = null, nowMs) {
  if (!message) return message;
  const [body, tags] = tgSplit(message);
  if (kind === "story") return body ? body.replace(/#[^\s#]+/g, "").trim() : body;
  const out = tgChoose(body, [...tags, ...extra], kind, dic || TAGS_DIC || tgMinimal(), last, nowMs);
  return body ? `${body}\n\n${out.join(" ")}` : out.join(" ");
}
function tgMinimal() { return { schema: TG_SCHEMA, version: 0, caps: { ...TG_CAPS }, generic: [...TG_GENERIC], drop: [...TG_DROP], comps: {}, entities: {}, events: [], hot: {} }; }
function tgTagOk(t) {
  if (typeof t !== "string" || !t.startsWith("#") || t.length < 3 || t.length > 45 || /\s/.test(t)) return false;
  if (tgIsLatin(t)) return tgLatinOk(t);
  if (!/[\u0600-\u06FF]/.test(t) || /[^\u0621-\u064A\u0660-\u0669\u0670_0-9#]/.test(t)) return false;
  return !TG_BANNED.test(t);
}
function tgAllTags(d) { return [...Object.values(d.comps || {}).map((c) => c.tag), ...Object.keys(d.entities || {}), ...(d.events || []).map((e) => e.tag)]; }
function tagsValidate(d, prev, nowMs, maxChanges = 25) {
  const e = [];
  if (!d || typeof d !== "object" || d.schema !== TG_SCHEMA) return ["schema"];
  if (JSON.stringify(d).length > 120000) e.push("too big");
  for (const [k, v] of Object.entries(d.caps || {})) if (!(k in TG_CAPS) || !Number.isInteger(v) || v > TG_CAPS[k] || v < 0) e.push("caps " + k);
  for (const g of d.generic || []) if (!TG_GENERIC.includes(g)) e.push("generic " + g);
  const nameOk = (n) => typeof n === "string" && /[\u0600-\u06FF]/.test(n) && !/[A-Za-z]/.test(n) && !TG_BANNED.test(n);
  for (const [cid, c] of Object.entries(d.comps || {})) { if (c.official && !tgLatinOk(c.official)) e.push("official " + c.official); for (const n of c.names || []) if (!nameOk(n)) e.push(`name ${cid}`); }
  for (const [t, x] of Object.entries(d.entities || {})) { if (!["club", "nat", "player", "auto", "event", "label"].includes(x.type)) e.push("type " + t); for (const n of x.names || []) if (!nameOk(n)) e.push("name " + t); }
  const lim = tgIso((nowMs || Date.now()) + 8 * 86400e3);
  for (const ev of d.events || []) { if (typeof ev.until !== "string" || ev.until > lim) e.push("event until " + ev.tag); if (!TG_EVENT_WORDS.some((w) => tgNorm(ev.tag || "").includes(tgNorm(w)))) e.push("event word " + ev.tag); }
  const all = tgAllTags(d);
  for (const t of all) if (!tgTagOk(t) || tgIsLatin(t)) e.push("bad tag " + t);
  const keys = all.filter((t) => typeof t === "string").map(tgNorm), dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  if (dup.length) e.push("two spellings " + dup.slice(0, 5).join(","));
  if (prev && prev.schema === TG_SCHEMA) {
    const a = new Map(tgAllTags(prev).map((t) => [tgNorm(t), t])), b = new Map(all.map((t) => [tgNorm(t), t]));
    let ch = 0; for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) ch++;
    if (ch > maxChanges) e.push(`too many changes ${ch}`);
    if (b.size < 0.8 * a.size) e.push("dictionary shrank > 20%");
  }
  return e;
}
function tagsSelftest(dic) {
  const errs = [], S = [["⚽ هدف لريال مدريد!\n\n#دوري_ابطال_اوروبا #ريال_مدريد #UCL #football #sport #رياضة", "post"], ["قرعة دوري أبطال إفريقيا\n\n#دوري_أبطال_أفريقيا #قرعة", "post"],
    ["نتائج الليلة\n\n#كرة_القدم #football #رياضة #sport #نتائج_الليلة #مع_قهوة_سبور", "reel"], ["ستوري\n#قرعة #مع_قهوة_سبور", "story"], ["نص بلا وسوم", "post"]];
  let last = null;
  for (const [m, kind] of S) {
    const out = tgRetag(m, kind, [], dic, last), tl = tgSplit(out)[1];
    if (kind === "story") { if (out.includes("#")) errs.push("story has tags"); continue; }
    if (!tl.length || tl[tl.length - 1] !== TG_BRAND) errs.push("brand not last");
    if (tl.length > TG_CAPS[kind]) errs.push("too many tags " + kind);
    if (tl.some((t) => ["رياضه", "sport"].includes(tgNorm(t)))) errs.push("retired tag");
    if (tl.some((t) => tgIsLatin(t) && !tgLatinOk(t))) errs.push("latin");
    if (new Set(tl.map(tgNorm)).size !== tl.length) errs.push("duplicate spelling");
    if (last && JSON.stringify(tl) === JSON.stringify(last)) errs.push("identical consecutive");
    last = tl;
  }
  return errs;
}
async function tagsLoad(env, force = false) { // runtime dictionary (KV tags:dict) -> TAGS_DIC; never throws
  TAGS_V2_ON = !(env && env.TAGS_V2 === "false");
  if (!force && Date.now() - TAGS_AT < 600e3) return TAGS_DIC;
  TAGS_AT = Date.now();
  try {
    const raw = env && env.STATE ? await env.STATE.get("tags:dict") : null;
    if (raw) { const d = JSON.parse(raw); if (!tagsValidate(d).length && !tagsSelftest(d).length) { TAGS_DIC = d; TAGS_SRC = "kv"; return d; } }
  } catch {}
  TAGS_DIC = TAGS_SEED; TAGS_SRC = "seed"; return TAGS_DIC;
}
async function tagsRoute(req, env) { // GET /tags (public read-only) | ?selftest=1 | ?lkg=1 | ?log=1 ; POST /tags {dict} | ?op=rollback (x-kahwa-key = TAGS_KEY)
  const u = new URL(req.url), q = u.searchParams;
  if (req.method === "GET") {
    await tagsLoad(env, true);
    if (q.get("log") === "1") return Response.json({ ok: true, log: JSON.parse((await env.STATE.get("tags:log")) || "[]") });
    if (q.get("lkg") === "1") return Response.json({ ok: true, dict: JSON.parse((await env.STATE.get("tags:lkg")) || "null") });
    const out = { ok: true, src: TAGS_SRC, version: (TAGS_DIC || {}).version, dict: TAGS_DIC };
    if (q.get("selftest") === "1") { const e = [...tagsValidate(TAGS_DIC), ...tagsSelftest(TAGS_DIC)]; out.ok = !e.length; out.errs = e; }
    return Response.json(out, { headers: { "cache-control": "max-age=300" } });
  }
  if (!env.TAGS_KEY || req.headers.get("x-kahwa-key") !== env.TAGS_KEY.trim()) return new Response("no", { status: 403 });
  const log = async (o) => { try { const L = JSON.parse((await env.STATE.get("tags:log")) || "[]"); L.unshift({ t: tgIso(), ...o }); await env.STATE.put("tags:log", JSON.stringify(L.slice(0, 40))); } catch {} };
  if (q.get("op") === "rollback") {
    const lkg = await env.STATE.get("tags:lkg");
    if (lkg) { await env.STATE.put("tags:dict", lkg); } else { await env.STATE.delete("tags:dict"); }
    TAGS_AT = 0; await log({ op: "rollback", to: lkg ? (JSON.parse(lkg).version || "?") : "seed" });
    return Response.json({ ok: true, rolled_back: true });
  }
  const b = await req.json().catch(() => ({})), d = b.dict;
  const curRaw = await env.STATE.get("tags:dict"), cur = curRaw ? JSON.parse(curRaw) : TAGS_SEED;
  const errs = [...tagsValidate(d, cur), ...tagsSelftest(d)];
  if (errs.length) { await log({ op: "rejected", v: d && d.version, errs: errs.slice(0, 8) }); return Response.json({ ok: false, errs }, { status: 422 }); }
  if (curRaw) await env.STATE.put("tags:lkg", curRaw);
  await env.STATE.put("tags:dict", JSON.stringify(d)); TAGS_DIC = d; TAGS_SRC = "kv"; TAGS_AT = Date.now();
  await log({ op: "published", v: d.version, by: d.source || "" });
  return Response.json({ ok: true, version: d.version });
}
const tagsState = () => ({ src: TAGS_SRC, version: (TAGS_DIC || {}).version, last: TAGS_LAST, on: TAGS_V2_ON });
const tagsReset = () => { TAGS_DIC = TAGS_SEED; TAGS_AT = 0; TAGS_SRC = "seed"; TAGS_LAST = null; TAGS_LAST_BODY = ""; TAGS_V2_ON = true; };
const tagsSet = (d) => { TAGS_DIC = d; TAGS_AT = Date.now(); };
// ===== /HASHTAG METHOD v2 =====
function tagify(msg, extra = [], kind = "post") {
  if (!msg) return msg;
  msg = String(msg).replace(/[\u{1F4C5}\u{1F4C6}\u{1F5D3}]\uFE0F?[ \t]?/gu, "");
  msg = String(msg).replace(/#\[\[(.+?)\]\]/g, (_, x) => "#" + x.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, ""));
  const lines = msg.replace(/\s+$/, "").split("\n");
  const tags = [];
  while (lines.length) {
    const l = lines[lines.length - 1].trim();
    if (l === "") { lines.pop(); continue; }
    if (/^(?:#[^\s#]+\s*)+$/u.test(l)) { tags.unshift(...l.split(/\s+/)); lines.pop(); continue; }
    break;
  }
  let body = lines.join("\n").replace(/[ \t]*#Kahwa_?sports\b/gi, "").replace(/\s+$/, "");
  if (REACH_ON) body = reachClean(body); // reach audit 2026-10-28
  if (TAGS_V2_ON) { // hashtag method v2 (2026-10-28)
    if (kind === "story") return guardText(body.replace(/#[^\s#]+/g, "").trim()).text;
    const again = TAGS_LAST && body === TAGS_LAST_BODY; // same caption again (re-tagify / retry / duplicate): same set, so dedupe still matches
    const out = tgChoose(body, [...tags, ...extra], kind, TAGS_DIC || tgMinimal(), again ? null : TAGS_LAST);
    TAGS_LAST = out; TAGS_LAST_BODY = body;
    return guardText(`${body}\n\n${out.join(" ")}`).text;
  }
  const topic = [];
  for (const t of [...tags, ...extra]) {
    const k = t.replace(/[_\s]+$/, "");
    if (!k || k === "#" || GENERIC_TAGS.has(k.toLowerCase()) || topic.includes(k)) continue;
    if (topic.length < 3) topic.push(k);
  }
  return guardText(`${body}\n\n${[...STD_TAGS, ...topic, BRAND_TAG].join(" ")}`).text;
}
const EH = { headers: { "user-agent": "Mozilla/5.0" } };

async function tsdbEvents(env, dates, ttl = 3600) { // Algerian Ligue 1 via TheSportsDB free key (league 4753); dates "YYYYMMDD" or "A-B"
  const [a, b] = dates.split("-"), out = [];
  const d0 = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)), d1 = b ? Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)) : d0;
  for (let t = d0; t <= d1 && out.length < 40; t += 86400000) {
    const ds = new Date(t).toISOString().slice(0, 10), key = "tsdb:" + ds;
    let ev = await env.STATE.get(key, "json");
    if (!ev) {
      try {
        const j = await (await fetch(`https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=${ds}&l=4753`, EH)).json();
        ev = (j.events || []).map((e) => ({ id: "t" + e.idEvent, date: `${e.dateEvent}T${(e.strTime || "00:00:00").slice(0, 8)}Z`, st: e.intHomeScore != null && e.intHomeScore !== "" ? "post" : "pre", home: e.strHomeTeam, away: e.strAwayTeam, pop: 1 }));
        await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ttl });
      } catch { ev = []; }
    }
    out.push(...ev);
  }
  return out;
}
async function espnEvents(env, lg, dates, ttl = 3600) {
  if (lg === "alg") return tsdbEvents(env, dates, ttl);
  const key = `sb:${lg}:${dates}`;
  const c = await env.STATE.get(key, "json"); if (c && c.length) return c; // 2026-11-17: a cached [] is a MISS — [] is truthy and poisoned ?job=fixtures (all 13 leagues empty)
  let ev = null;
  const fb = await fotmobEvents(env, lg, dates); if (fb) ev = fb; // owner 2026-11-16: FotMob FIRST (proven accurate vs CAF; ESPN wrong 1h on Eritrea) — ESPN is the fallback now
  if (!ev || !ev.length) {
    try {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${dates}`, EH)).json();
      ev = (j.events || []).map((e) => { const cs = e.competitions?.[0]?.competitors || []; const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
        return { id: e.id, date: e.date, st: e.status?.type?.state, home: h?.team?.displayName, away: a?.team?.displayName }; });
    } catch { ev = null; }
    if (ev && ev.length) { const ck = await fmKoCheck(env, lg, dates, ev); ev = ck.evs; } // ESPN fallback still FotMob-verified (same guard, reversed direction)
    if (ev && ev.length && !fb) { const tk = await tsdbKoCheck(env, ev); ev = tk.evs; } // FotMob DEAD (null = unreachable): ESPN is the sole source — verify KO vs TheSportsDB (§5, free key 123, fail-closed)
  }
  if (!ev) return [];
  if (ev.length) await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ttl }); // 2026-11-17: never cache [] — an empty result must be re-fetched next tick
  return ev;
}
// Resolve an ESPN event id for a FotMob event (lineup leg needs the ESPN summary for rosters).
// Fetches the ESPN scoreboard once per (league, day, teams) and caches the id 6h (KV espnid:).
// Returns "" when ESPN is unreachable or the match is not in its scoreboard (fail-closed: the lineup is skipped, retried next tick).
async function espnIdFor(env, lg, day, home, away) {
  const hk = teamKey(home || "").k, ak = teamKey(away || "").k; if (!hk || !ak) return "";
  const key = "espnid:" + lg + ":" + day + ":" + hk + "|" + ak;
  try { const c = await env.STATE.get(key); if (c) return c === "miss" ? "" : c; } catch {}
  let id = "", fetched = false;
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    fetched = true;
    for (const e of (j.events || [])) {
      const cs = e.competitions?.[0]?.competitors || [];
      const h = cs.find((x) => x.homeAway === "home")?.team?.displayName || "", a = cs.find((x) => x.homeAway === "away")?.team?.displayName || "";
      if ((teamKey(h).k === hk && teamKey(a).k === ak) || (teamKey(h).k === ak && teamKey(a).k === hk)) { id = String(e.id); break; }
    }
  } catch {}
  // 2026-11-16: a transient scoreboard failure must NOT poison the cache for 6h (Greece-Serbia + Switzerland-Scotland lineups never posted). Cache "miss" only when the scoreboard was fetched but the match is absent, and only for 15 min so a late-appearing match is still found. On fetch failure, cache nothing (retry next tick).
  try { if (id) await env.STATE.put(key, id, { expirationTtl: 21600 }); else if (fetched) await env.STATE.put(key, "miss", { expirationTtl: 900 }); } catch {}
  return id;
}

// ===== ESPN direct kickoff detector (owner promise ~2026-11-14 20:13 CET; built 2026-11-15) =====
// The Bluesky feed posts KICKOFF only when a goalbot actor happens to post it; a
// missed/slow actor means a match starts with no kickoff post at all. This detector
// polls the ESPN scoreboard for today's popular matches on the per-minute cron tick
// and fires ONE kickoff post per match on the pre -> in flip of
// events[].status.type.state ("pre" | "in" | "post" — the same field espnEvents and
// lineupRun already read; status.type.name carries the finer phase, e.g.
// STATUS_POSTPONED). It does NOT replace the feed path: a feed KICKOFF that arrives
// first still posts through run__0. 2026-11-16 (Somalia-Ghana): the two paths did NOT
// dedupe — the feed claims ev:+sha16(evKey("ko",ar)) (caption-based), the detector
// claims ko:fire:+espnId, and bufferPost's pub: hashes [text,image] which differ when
// crests/tagify vary — so BOTH posted the same KO 59 s apart. The koSharedKey
// (match-identity: sorted teamKeys + day) is now claimed by BOTH paths before any
// publish, so exactly one kickoff post goes out per match.
// State: one key per match-day in the DO/KV STATE store, ko:<YYYYMMDD>:<espnId> =
// "pre" | "in" | "post" | "dead" (TTL 2 days). The flip fires only from a stored
// "pre": a match first seen already "in" never fires (no proof it just started), a
// "post"/"dead" match never fires again, and postponed/cancelled/abandoned/suspended
// matches are parked as "dead" (a reschedule gets a new date key, so it can still
// fire on its real day). A merely DELAYED match stays "pre" and fires when it
// actually starts. Kill-switch: KO_DETECT=false disables the detector; no new toml
// var is needed (absent = on). Subrequest budget: one scoreboard fetch per league
// per minute worst case, usually zero — the kosb: cache TTL is 60 s, and it uses its
// OWN key on purpose (espnEvents' sb: cache lives 1 h and would hide the flip).
// The detector runs on the per-minute path only (not the :00/:05 5-min slots), so a
// flip is seen at most ~2 min late — inside the 30-min MAX_AGE freshness window.
// It polls yesterday + today (UTC) so the 00:00-00:59 Algiers hour (23:00-23:59 UTC
// the day before) is covered too.
const KO_STATE_TTL = 2 * 86400;
const KO_DEAD_RE = /postpon|cancel|abandon|suspend/i;
// ===== Lineup -> coverage linkage (owner order 2026-11-16: "كيفاش نديرو التشكيلة ومانجوزوش الماتش") =====
// A lineup post is a promise that the match will be covered in detail. lineupRun
// records every posted lineup here; kickoffTick + mustCoverTick honour the record
// so a match the general live list missed still gets its kickoff, goals and FT.
// (Namibia x Cameroon 2026-11-16: lineup posted 12:21Z, but no kickoff/goal ever
// fired — the feed path never saw it as live, and the detector was not deployed.
// FotMob HAD the match live at 13:00Z, 0-1 at 26'; the data was there.)
// State: one record per match, mc:<YYYYMMDD>:<espnId> = JSON
// {day, espnId, fmId, home, away, lg, lgAr, ko} (TTL = time to KO + 4 h, so it
// self-cleans after the match). A daily index mcday:<YYYYMMDD> = JSON array of the
// same records lets mustCoverTick enumerate today's must-cover matches (the
// DO/KV store has no reliable list operation). Fail-closed: a missing, expired
// or unparseable record changes nothing.
const MC_TTL_AFTER_KO = 4 * 3600;
const mcKey = (day, espnId) => `mc:${day}:${espnId}`;
const mcDayKey = (day) => `mcday:${day}`;
async function mcWrite(env, rec) { // write the record + append to the daily index; never throws
  try {
    const koMs = Date.parse(rec.ko || "");
    const ttl = Number.isNaN(koMs) ? 6 * 3600 : Math.max(3600, Math.ceil((koMs - Date.now()) / 1000) + MC_TTL_AFTER_KO);
    await env.STATE.put(mcKey(rec.day, rec.espnId), JSON.stringify(rec), { expirationTtl: ttl });
    try {
      const dk = mcDayKey(rec.day);
      let arr = [];
      try { const cur = await env.STATE.get(dk); if (cur) arr = JSON.parse(cur); if (!Array.isArray(arr)) arr = []; } catch {}
      if (!arr.some((r) => r && r.espnId === rec.espnId)) arr.push(rec);
      await env.STATE.put(dk, JSON.stringify(arr), { expirationTtl: ttl });
    } catch {}
    if (d1On(env)) { try { await d1Run(env, "INSERT OR REPLACE INTO mc_matches(day, espn_id, fm_id, payload, expires_at) VALUES(?, ?, ?, ?, ?)", [rec.day, rec.espnId, rec.fmId || "", JSON.stringify(rec), Date.now() + ttl * 1000]); } catch (e) { try { await guardLog(env, "d1_fallback", "mc_write " + rec.day + ":" + rec.espnId, ["d1"]); } catch {} } } // D1 PRIMARY: per-record row (the day array above stays the DO/KV mirror)
  } catch {}
}
async function mcGet(env, day, espnId) { // -> record object or null; never throws
  if (d1On(env)) { try { const row = await d1First(env, "SELECT payload FROM mc_matches WHERE day = ? AND espn_id = ? AND expires_at > ?", [day, espnId, Date.now()]); if (row && row.payload) { const r = JSON.parse(row.payload); if (r && r.espnId) return r; } } catch {} }
  try { const c = await env.STATE.get(mcKey(day, espnId)); if (!c) return null; const r = JSON.parse(c); return r && r.espnId ? r : null; } catch { return null; }
}
async function mcDay(env, day) { // -> array of records for the day (usually 0-3); never throws
  const byId = new Map(); // D1 PRIMARY: per-record rows first (D1 wins on conflict), then the DO/KV day array fills the rest
  if (d1On(env)) { try { const r = await d1All(env, "SELECT payload FROM mc_matches WHERE day = ? AND expires_at > ?", [day, Date.now()]); for (const x of (r && r.results) || []) { try { const rec = JSON.parse(x.payload); if (rec && rec.espnId) byId.set(rec.espnId, rec); } catch {} } } catch {} }
  try { const c = await env.STATE.get(mcDayKey(day)); if (c) { const a = JSON.parse(c); if (Array.isArray(a)) for (const r of a) if (r && r.espnId && !byId.has(r.espnId)) byId.set(r.espnId, r); } } catch {}
  return [...byId.values()];
}
// ===== Per-fixture blocklist + per-actor trust (CRB–CSC radical fix, design §5.6) =====
// A proven-phantom fixture can never post again through any path: the
// blocklist key is `blocked:<fmId>` (or `blocked:<day>:<teamKey(home)>:
// <teamKey(away)>` when there is no FotMob id), TTL 7 days (a rescheduled
// fixture gets a new date key). D1 primary + KV mirror (the mcWrite/mcGet
// pattern); a per-invocation memo keeps the check cheap and makes a block
// written mid-tick visible to later items in the SAME tick (the CRB phantom
// half: the KO writes the block, the HT 33 min later must see it).
// Actor trust: each feed actor starts at 100. −25 per fixture-truth
// contradiction, −10 per score contradiction, +1 per 100 consecutive
// truth-confirmed items (cap 100). At ≤0 the actor is kill-switched: its
// items are held, never posted, until a human re-enables it (trustReset +
// a guard-log line — an operator action, no endpoint calls it).
const TRUTH_BLOCK_TTL = 7 * 86400;
const TRUTH_TRUST_START = 100, TRUTH_TRUST_KILL = 0;
const TRUTH_TRUST_DEC_TRUTH = 25, TRUTH_TRUST_DEC_SCORE = 10, TRUTH_TRUST_STREAK = 100;
const TRUTH_TRUST_TTL = 90 * 86400;
const truthBlockKeyFm = (fmId) => `blocked:${fmId}`;
const truthBlockKeyPair = (day, home, away) => { const ks = [teamKey(home).k, teamKey(away).k].sort(); return `blocked:${day}:${ks[0]}:${ks[1]}`; };
function truthMemo(env) { if (!env.__truthBlocked) env.__truthBlocked = new Map(); return env.__truthBlocked; }
async function truthBlockWrite(env, { fmId, home, away, day, reason, actor }) { // returns the block key; never throws. D1 first, KV mirror on failure. Writes BOTH keys when both are known (fmId + pair): the fmId key is checked by the hooks once fixtureTruth resolves the id, the pair key is checked by the top-of-loop gate before any FotMob lookup — writing only one left the other gate blind (PR B fix, found by the F1c/F3c tests: a goal-drop blocklisted by fmId alone was invisible to the pair check).
  const now = Date.now(), exp = now + TRUTH_BLOCK_TTL * 1000;
  const keys = [];
  if (fmId) keys.push(truthBlockKeyFm(fmId));
  if (home && away) keys.push(truthBlockKeyPair(day || ymd(new Date()), home, away));
  if (!keys.length) return null;
  const key = keys[0];
  const val = JSON.stringify({ reason: reason || "postponed", actor: actor || "", firstSeen: new Date(now).toISOString(), home: home || "", away: away || "", fmId: fmId || "" });
  for (const k of keys) {
    if (d1On(env)) { try { await d1Run(env, "INSERT OR REPLACE INTO blocked_fixtures(fixture_key, reason, actor, payload, created_at, expires_at) VALUES(?, ?, ?, ?, ?, ?)", [k, reason || "postponed", actor || "", val, now, exp]); } catch (e) { try { await guardLog(env, "d1_fallback", "block_write " + k, ["d1"]); } catch {} } }
    try { if (env.STATE.putBatched) await env.STATE.putBatched(k, val, { expirationTtl: TRUTH_BLOCK_TTL }); else await env.STATE.put(k, val, { expirationTtl: TRUTH_BLOCK_TTL }); } catch {}
    truthMemo(env).set(k, true);
  }
  return key;
}
async function isBlocked(env, { fmId, home, away, day }) { // true when a live block entry exists for the fixture. Never throws; a store outage reads as NOT blocked (the truth gate itself is the primary defense — the blocklist only prevents re-polling).
  const keys = [];
  if (fmId) keys.push(truthBlockKeyFm(fmId));
  if (home && away) keys.push(truthBlockKeyPair(day || ymd(new Date()), home, away));
  const memo = truthMemo(env);
  for (const k of keys) {
    if (memo.has(k)) return memo.get(k);
    let hit = false;
    if (d1On(env)) { try { const row = await d1First(env, "SELECT 1 AS one FROM blocked_fixtures WHERE fixture_key = ? AND expires_at > ?", [k, Date.now()]); if (row) hit = true; } catch {} }
    if (!hit) { try { if (await env.STATE.get(k)) hit = true; } catch {} }
    memo.set(k, hit);
    if (hit) return true;
  }
  return false;
}
async function trustGet(env, actor) { // {score, streak} — never throws; missing = fresh {100, 0}; a store outage reads as fresh (fail open toward posting — the truth gate still protects each item).
  const fresh = { score: TRUTH_TRUST_START, streak: 0 };
  if (!actor) return fresh;
  if (d1On(env)) { try { const row = await d1First(env, "SELECT score, streak FROM actor_trust WHERE actor = ? AND expires_at > ?", [actor, Date.now()]); if (row) return { score: +row.score || 0, streak: +row.streak || 0 }; } catch {} }
  try { const c = await env.STATE.get("trust:" + actor); if (c) { const r = JSON.parse(c); if (r && typeof r.score === "number") return { score: r.score, streak: r.streak || 0 }; } } catch {}
  return fresh;
}
async function trustWrite(env, actor, rec) { // persist one trust record (D1 + KV mirror); never throws
  const now = Date.now(), exp = now + TRUTH_TRUST_TTL * 1000;
  if (d1On(env)) { try { await d1Run(env, "INSERT OR REPLACE INTO actor_trust(actor, score, streak, updated_at, expires_at) VALUES(?, ?, ?, ?, ?)", [actor, rec.score, rec.streak, now, exp]); } catch (e) { try { await guardLog(env, "d1_fallback", "trust_write " + actor, ["d1"]); } catch {} } }
  try { await env.STATE.put("trust:" + actor, JSON.stringify(rec), { expirationTtl: TRUTH_TRUST_TTL }); } catch {}
}
async function trustDec(env, actor, n, reason) { // decrement by n (truth −25, score −10); the streak resets. Returns the new {score, streak}. Logs trust_kill once when the score hits 0 (the kill-switch engages).
  if (!actor) return { score: TRUTH_TRUST_START, streak: 0 };
  const cur = await trustGet(env, actor);
  const next = { score: Math.max(TRUTH_TRUST_KILL, cur.score - n), streak: 0 };
  await trustWrite(env, actor, next);
  if (next.score <= TRUTH_TRUST_KILL && cur.score > TRUTH_TRUST_KILL) { try { await guardLog(env, "trust_kill", JSON.stringify({ actor, reason: reason || "", score: next.score }), ["trust"]); } catch {} }
  return next;
}
async function trustBump(env, actor) { // one truth-confirmed item: streak +1; at 100 consecutive confirmed -> score +1 (cap 100), streak reset. Returns the new {score, streak}.
  if (!actor) return { score: TRUTH_TRUST_START, streak: 0 };
  const cur = await trustGet(env, actor);
  if (cur.score >= TRUTH_TRUST_START) return { score: TRUTH_TRUST_START, streak: 0 };
  const streak = cur.streak + 1;
  const next = streak >= TRUTH_TRUST_STREAK ? { score: Math.min(TRUTH_TRUST_START, cur.score + 1), streak: 0 } : { score: cur.score, streak };
  await trustWrite(env, actor, next);
  return next;
}
async function trustReset(env, actor) { // HUMAN re-enable after a kill-switch: score back to 100, streak 0, guard-log line. Exported for the operator; no worker endpoint calls it.
  if (!actor) return { score: TRUTH_TRUST_START, streak: 0 };
  const next = { score: TRUTH_TRUST_START, streak: 0 };
  await trustWrite(env, actor, next);
  try { await guardLog(env, "trust_reset", JSON.stringify({ actor }), ["trust"]); } catch {}
  return next;
}
// ===== CONCACAF remaining matches (owner order 2026-11-16: "المباريات اللي بقات تاع
// الكونكاكاف لازم نعقبوها بالتفاصيل على خاطر كلها مهمة") =====
// The remaining CONCACAF matches (Nations League final group matches Nov 16-18 2026,
// quarterfinals Nov 2026, finals Mar 2027; World Cup qualifiers) are ALL important
// and get detailed coverage (kickoff, goals, FT) even with no BIG-list team. This
// lifts the no-big-team block only until 2027-04-01; after that the old gate
// returns (only important CONCACAF matches post). DIV2 / CUP / banned gates are
// untouched. Fail-closed: an unparseable date keeps the old gate.
const CONCACAF_ALL_IMPORTANT_UNTIL = "2027-04-01";
const concacafImportantNow = (now = Date.now()) => { try { return now < Date.parse(CONCACAF_ALL_IMPORTANT_UNTIL + "T00:00:00Z"); } catch { return false; } };
// English display names for the ESPN league keys (used when mustCoverTick synthesises
// feed-style text for toArabic; the feed itself carries these names).
const LG_EN = { "caf.champions": "CAF Champions League", "caf.confed": "CAF Confederation Cup", "caf.nations_qual": "Africa Cup of Nations - Qualification", "caf.nations": "Africa Cup of Nations", "eng.1": "English Premier League", "esp.1": "Spanish La Liga", "ita.1": "Italian Serie A", "ger.1": "German Bundesliga", "fra.1": "French Ligue 1", "uefa.champions": "UEFA Champions League", "uefa.europa": "UEFA Europa League", "uefa.nations": "UEFA Nations League", "concacaf.nations": "CONCACAF Nations League", "concacaf.gold": "CONCACAF Gold Cup", "concacaf.champions": "CONCACAF Champions Cup", "fifa.worldq": "FIFA World Cup Qualification", "fifa.worldq.caf": "FIFA World Cup Qualification", "sau.1": "Saudi Pro League", "bra.1": "Brazilian Serie A", "arg.1": "Argentine Liga Profesional de Fútbol", "alg": "Algerian Ligue 1", "egy.1": "Egyptian Premier League", "egy.cup": "Egypt Cup", "afc.champions": "AFC Champions League Elite" };
const koKey = (e) => `ko:${ymd(new Date(e.date))}:${e.id}`;
// 2026-11-16 (radical, Somalia-Ghana double KO): ONE kickoff post per match, whichever
// path detects it first. The feed path (run) and the ESPN detector (kickoffTick) are
// independent and their existing dedupes do NOT coincide: run claims ev:+sha16(evKey("ko",ar))
// (caption-based), kickoffTick claims ko:fire:+espnId, and bufferPost's pub: claim hashes
// [text,image] which differ when crests/tagify vary. So both posted the same KO 59 s apart
// (detector 15:03:44Z, feed 15:04:43Z). This shared key is match-identity only
// (sorted normalised teamKeys + day) — claimed by BOTH paths before any publish.
const koSharedKey = (home, away, day) => { const ks = [teamKey(home).k, teamKey(away).k].sort(); return `ko:shared:${day}:${ks[0]}:${ks[1]}`; };
const koFmKey = (day, fmId) => `ko:shared:${day}:fm${fmId}`; // 2026-11-25 (Sabah FA/FK double KO): canonical KO identity — the FotMob match id, identical whatever spelling the feed/ESPN/FotMob use for the teams. Claimed by BOTH KO paths (feed run__0 + detector kickoffTick) alongside the pair key above; either key coinciding stops the duplicate. The pair key is spelling-derived and can split again on the next unseen suffix; this one cannot — fmFindMatch's prefix fallback resolves even a split spelling to the same id when the pair is unique that day (Sabah FA vs Sabah FK both resolve to 6106421).
async function koFetchDay(env, lg, day) { // today's scoreboard for one league, 120 s cache under its OWN kosb: key; never throws — 2026-11-25 (subrequest-budget fix): the 60 s TTL vs the 60 s tick interval made the 28-fetch ESPN burst borderline-every-tick; 120 s survives 2 ticks. KO detection still has the FotMob fast path (fmStartedSet, fresh every tick) and ESPN itself lags 3-5 min behind the whistle.
  const key = `kosb:${lg}:${day}`;
  try { const c = await env.STATE.get(key, "json"); if (c) return c; } catch {}
  let ev = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    const lgName = j.leagues?.[0]?.name || "";
    ev = (j.events || []).map((e) => { const cs = e.competitions?.[0]?.competitors || []; const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
      return { id: e.id, date: e.date, st: e.status?.type?.state, stName: e.status?.type?.name || "", stDetail: e.status?.type?.detail || "", home: h?.team?.displayName, away: a?.team?.displayName, lgName }; });
    try { await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: 120 }); } catch {}
  } catch {}
  return ev;
}
// Pure transition decision (harness-testable): prev = stored state or null.
function koDecide(prev, ev, now = Date.now()) {
  if (!ev || !ev.home || !ev.away) return { fire: false, next: prev, why: "no_teams" };
  if (prev === "post" || prev === "dead") return { fire: false, next: prev, why: "terminal" }; // terminal states never leave
  const dead = KO_DEAD_RE.test(`${ev.stName || ""} ${ev.stDetail || ""}`);
  if (ev.st === "post" || dead) return { fire: false, next: dead ? "dead" : "post", why: dead ? "dead" : "post" };
  if (ev.st === "pre") return { fire: false, next: "pre", why: "pre" };
  if (ev.st !== "in") return { fire: false, next: prev, why: "unknown_state" };
  if (prev !== "pre") return { fire: false, next: "in", why: prev ? "already_in" : "first_seen_in" };
  return { fire: true, next: "in", why: "flip" };
}
// Same gate OUTCOMES as toArabic, for a structured ESPN match (no feed text):
// banned -> 2nd division (categorical, whatever the teams) -> CONCACAF with no big
// team -> small match (no big team, no Arab NT). Returns "" (pass) or the reason.
// (toArabic's separate cup-small check is subsumed by "small": a small cup tie is
// a small match, and a big/Arab cup tie passes here exactly as it posts there.)
function koGatePass(ev, leagueName, isFinal) { // isFinal: STEP 2 — a new-league cup final's kickoff always passes
  const home = ev.home || "", away = ev.away || "", lg = leagueName || ev.lgName || "";
  if (isBanned(`${home} ${away} ${lg}`)) return "banned";
  if (DIV2_RE.test(lg)) return "div2";
  // STEP 2 (Momo 2026-11-20 "الجداد فقط"): a cup-final kickoff passes, whatever
  // the teams — new leagues' cups only. NOTE: kickoffTick iterates ESPN_LG,
  // which carries NO cup keys, so no cup KO reaches here today; cup KOs come
  // via the feed path (run__0 re-run). This bypass is ready for the day a cup
  // league is added to ESPN_LG — until then it is exercised by tests only.
  if (isFinal && isNewLeagueCup(lg, "")) return "";
  // owner rule 2026-11-20 (Momo: Brazil — only high-viewership matches): kickoffs
  // need BOTH teams big too (lg here is the ESPN display name, "Brazilian Serie A").
  if (/^Brazilian Serie A$/i.test(lg) && !(isBraBig(home) && isBraBig(away))) return "brazil";
  // owner rule 2026-11-20 (Momo: Argentina — only high-viewership matches): kickoffs
  // need BOTH teams big too (lg here is the ESPN display name).
  if (/^Argentine Liga Profesional de Fútbol$/i.test(lg) && !(isArgBig(home) && isArgBig(away))) {
    // 2026-11-26 (Momo: Boca–Rivadavia): a league PLAYOFF (knockout) tie passes
    // on ONE big team. The signal rides on the ev object (ev.isPlayoff from the
    // caller's det, or ev.stage = FotMob tournamentStage). Regular season keeps both-big.
    if ((ev.isPlayoff || isArgPlayoffRound(ev.stage)) && (isArgBig(home) || isArgBig(away))) return "";
    return "argentina";
  }
  // owner rule 2026-11-21 (Momo: Egypt — only high-viewership matches): kickoffs
  // need BOTH teams big too (lg here is the LG_EN display name, "Egyptian Premier League").
  // Reached by the FotMob-KO loop in kickoffTick (Egypt has no ESPN scoreboard).
  if (/^Egyptian Premier League$/i.test(lg) && !(isEgyBig(home) && isEgyBig(away))) return "egypt";
  // owner rule 2026-11-20 (Momo: Saudi Pro League — only high-viewership matches):
  // kickoffs need BOTH teams big too (lg here is the LG_EN display name, "Saudi Pro League").
  // Reached by the FotMob-KO loop in kickoffTick (Saudi has no ESPN scoreboard) — without
  // this branch a one-big Saudi KO would post via kickoffTick while the feed blocks it.
  if (/^Saudi Pro League$/i.test(lg) && !(isSauBig(home) && isSauBig(away))) return "saudi";
  // owner rule 2026-11-20 (Tier B): Algerian Ligue 1 kickoffs need BOTH teams big too (latent — Algeria is src:"tsdb" today, unreachable; the branch exists so a future src change cannot silently re-open it).
  if ((lg === "alg" || /^Algerian Ligue/i.test(lg)) && !(isAlgBig7(home) && isAlgBig7(away))) return "algeria";
  const big = bigTeam(home) || bigTeam(away);
  const concacafImp = CONCACAF_RE.test(lg) && concacafImportantNow(); // owner 2026-11-16: remaining CONCACAF matches are all important until 2027-04-01 (lifts both the "concacaf" and the "small" blocks — a no-big-team CONCACAF match would otherwise still be "small")
  if (CONCACAF_RE.test(lg) && !big && !concacafImp) return "concacaf";
  const arab = CX_ARAB_NT.test(home) || CX_ARAB_NT.test(away);
  if (!big && !arab && !concacafImp) return "small";
  return "";
}
// 2026-11-26 (Momo: Boca–Rivadavia) — the playoff signal for the kickoff path.
// PR #33 wired the one-big playoff bypass into koGatePass, but no caller on the
// KO path ever set ev.isPlayoff / ev.stage: koFetchDay builds ESPN events with
// neither field, so the gate saw one big team + no signal and returned
// "argentina" (2x ko_skip 01:07/01:08 CET, no KO post). Resolve it here the way
// mustCoverTick already does (L5178): the FotMob matchDetails round via
// cupFinalRound. Memoised on the event object (undefined = unresolved);
// fail-closed false on any miss (FotMob down, twin not found, details empty).
// Argentine league only — every other league returns false without a fetch.
const PLAYOFF_KO_MAX_AGE_MS = 90 * 60 * 1000; // playoff KO rescue window: a deploy landing after the 30-min MAX_AGE still recovers the KO by itself (the robot posts it, nobody posts manually). Regular matches keep 30 min.
async function koArgPlayoff(env, e) {
  if (e.isPlayoff !== undefined) return e.isPlayoff;
  let v = false;
  try {
    if (/^Argentine Liga Profesional de Fútbol$/i.test(e.lgName || "") && isArgDomestic(e.lgName, "mustcover") === "l1") {
      const fmId = await fmFindMatch(env, { home: e.home, away: e.away }, "arg.1"); // league-scoped twin (same scope as mustCover's fmId records): a same-pair cup twin can never supply the round
      if (fmId) { const det = await fmDetails(env, fmId); v = isArgPlayoffRound(cupFinalRound(det)); }
    }
  } catch {}
  e.isPlayoff = v;
  return v;
}
// ===== 2026-11-24 (Botafogo radical fix) — the silent drop must be impossible =====
// The BOT–SAO miss was silent on THREE paths at once: kickoffTick/mustCoverTick
// RETURN their skip reasons but the scheduled handler discarded them; the feed
// path's `if (!ar) continue` dropped gated items with no trace; and a match
// kickoffTick never saw at all left nothing anywhere. Three traces below, all
// landing in the guard log (?review=1). None of them posts anything.
// --- (1) Tick-skip logger: log the signal skips from a tick's returned `out`.
// State noise (pre / already_in / first_seen_in / terminal / post / dead /
// unknown_state) is deliberately NOT logged: dozens per tick, zero signal.
const TICK_SKIP_LOG = new Set(["brazil", "argentina", "egypt", "saudi", "algeria", "small", "banned", "div2", "concacaf", "stale", "stale-posted", "stale-ft", "future", "cap", "dup_shared", "dup", "publish_fail", "publish", "guard_block", "dup_block", "quota_skip", "make_cap", "make_failed", "ap_failed", "bad_name", "resolve_fail", "gated", "af-drop", "feed-ft", "ft-throw"]); // 2026-11-26 (sports audit): "ft-throw" added — the FT branch's throw is now an out entry, so logTickSkips surfaces it
async function logTickSkips(env, tag, out) {
  try {
    if (!Array.isArray(out)) return;
    for (const e of out) {
      if (!e || !e.skip || !TICK_SKIP_LOG.has(e.skip)) continue;
      const h = e.home || "", a = e.away || "";
      if (!h || !a) continue;
      await guardLog(env, tag + "_skip", `${h} vs ${a} — ${e.lg || e.kind || "?"} :: skip=${e.skip}${e.min ? " " + e.min + "'" : ""}${e.player ? " " + e.player : ""}`, [e.fmId || e.id || ""]);
    }
  } catch {}
}
// --- (2) Feed-path gate-drop logger: which domestic both-big gate killed this
// item, and did it involve a big club? One line per match per day (module-level
// set, zero KV cost). A both-big failure naming a club that SHOULD be big
// (Cruzeiro vs Flamengo -> gate=brazil) is exactly the Botafogo shape.
const GATE_DROP_SEEN = new Set();
const TRUTH_QUAR_SEEN = new Set(); // actor_quarantined log, once per actor per day
function gateDropReason(sc, actor) {
  if (!sc || !sc.home || !sc.away) return "";
  if (isBraDomestic(sc.league, actor) && !braImportantMatch(sc.home, sc.away, sc.league, actor)) return "brazil";
  if (isArgDomestic(sc.league, actor) && !argImportantMatch(sc.home, sc.away, sc.league, actor)) return "argentina";
  if (isSauDomestic(sc.league, actor) && !sauImportantMatch(sc.home, sc.away, sc.league, actor)) return "saudi";
  if (isEgyDomestic(sc.league, actor) && !egyImportantMatch(sc.home, sc.away, sc.league, actor)) return "egypt";
  if (isAlgDomestic(sc.league, actor) && !algImportantMatch(sc.home, sc.away, sc.league, actor)) return "algeria";
  return "";
}
// --- (3) Lineup-without-KO detector: a posted lineup promises coverage
// (kickoff + goals + FT). If the kickoff window passes with no KO state for a
// match the gates would ALLOW, something broke between the lineup and the
// kickoff paths (scoreboard miss, fetch failure, a new gate) — surface it as a
// guard-log ALERT. It only logs (never posts, never double-posts) and it can
// never fire for an intentionally suppressed match (gate !== "" skips it) or
// when the feed already posted the KO (the shared-KO claim check covers both
// paths — the claim is readable via STATE.get, same DO namespace as kc_claim).
// A postponed/delayed match can produce ONE line: honest (the lineup did
// promise coverage) and worth a glance. Returns the watch entries.
async function lineupKoWatch(env, dry = false) {
  const out = [];
  try {
    const now = Date.now();
    const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
    let recs = [];
    for (const d of days) { try { recs.push(...(await mcDay(env, d))); } catch {} }
    let nAlert = 0;
    for (const rec of recs) {
      if (!rec || !rec.espnId || !rec.home || !rec.away || !rec.ko) continue;
      const koMs = Date.parse(rec.ko);
      if (Number.isNaN(koMs)) continue;
      const ageMin = (now - koMs) / 60000;
      if (ageMin < 10 || ageMin > 40) continue; // ESPN's flip lags ~3-5 min; after 40 min the KO is unrecoverable and the FT sweep owns the match
      const lgName = LG_EN[rec.lg] || rec.lg || "";
      let gate = koGatePass({ home: rec.home, away: rec.away, lgName }, lgName);
      // 2026-11-26 (Boca–Rivadavia): the watchdog was blind to playoff ties — same unwired signal as kickoffTick (its gate call passed no isPlayoff, so a playoff tie read "gated" and never alerted). Resolve it before calling the tie gated; only an "argentina" gate pays the lookup.
      if (gate === "argentina") { try { const evW = { home: rec.home, away: rec.away, lgName }; if (await koArgPlayoff(env, evW)) gate = koGatePass({ ...evW, isPlayoff: true }, lgName); } catch {} }
      if (gate) { out.push({ ...rec, watch: "gated", gate }); continue; } // intentionally suppressed — no alert, ever
      let st = null;
      try { st = await env.STATE.get(koKey({ date: rec.ko, id: rec.espnId })); } catch {}
      if (st === "in" || st === "post") { out.push({ ...rec, watch: "ok", state: st }); continue; }
      let shared = null; // did the FEED already post this KO? (shared claim, both paths)
      try { shared = await env.STATE.get(koSharedKey(rec.home, rec.away, rec.day)); } catch {}
      if (shared) { out.push({ ...rec, watch: "ok", state: st || null, via: "feed" }); continue; }
      out.push({ ...rec, watch: "alert", state: st || null, ageMin: Math.round(ageMin) });
      if (nAlert >= 5) continue;
      const akey = "alert:lineup_no_ko:" + rec.day + ":" + rec.espnId;
      let first = true;
      if (!dry) { try { first = await claimOnce(env, akey, 6 * 3600, "watch"); } catch { first = true; } } // fail-open toward visibility: a dead DO must not silence the alert
      if (first) { nAlert++; await guardLog(env, "lineup_no_ko", `${rec.home} vs ${rec.away} — ${lgName} :: lineup posted, no KO ${Math.round(ageMin)} min after kickoff (state=${st || "none"})`, [rec.espnId]);
        // §5.6 (radical fix): the lineup-truth watchdog — when the alert fires, check fixture truth. If the fixture is postponed/cancelled, write the blocklist entry (the lineup post itself stays — it was true when posted — but nothing further posts for that fixture) + log lineup_no_ko_postponed.
        try {
          const tL = await fixtureTruth(env, { home: rec.home, away: rec.away, league: lgName, actor: "watch" });
          if (tL && TRUTH_DROP_STATES.includes(tL.state)) {
            if (!dry) { try { await truthBlockWrite(env, { fmId: tL.fmId, home: rec.home, away: rec.away, day: rec.day, reason: tL.state, actor: "watch" }); } catch {} }
            try { await guardLog(env, "lineup_no_ko_postponed", `${rec.home} vs ${rec.away} — ${lgName} :: lineup posted, no KO, fixture ${tL.state} (blocklisted)`, [rec.espnId, "fm" + (tL.fmId || "?")]); } catch {}
          }
        } catch {}
      }
    }
  } catch {}
  return out;
}
// Kickoff caption in toArabic's exact KO style (same line, same tags); the caller
// resolves + tagifies it exactly like run__0 does.
function koCaption(ev, lgAr) {
  if (mangledTeam(ev.home) || mangledTeam(ev.away)) { badNameGuard("bad_name_ko", `${ev.home} vs ${ev.away}`, "espn"); return null; } // safety net (2026-11-20): ESPN KO path bypasses toArabic — never publish a mangled team name here either
  const ht = (x) => `#[[${x}]]`;
  const lg = lgAr || "";
  const tag = `${lg ? `\n\n🏆 ${lg}` : ""}\n\n${[ht(tr(ev.home)), ht(tr(ev.away)), ...(lg ? [ht(lg)] : []), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ")}`;
  return `🔔 انطلاق المباراة: ${flagOf(ev.home)}${tr(ev.home)} ضد ${flagOf(ev.away)}${tr(ev.away)}${tag}`;
}
async function koPublish(env, ar, image, top, ev, kind = "ko", via = "detector") { // run__0's publish tail for a ko event: chain, then Make (AP overflow when the Make month is spent); returns {via} — guard_block / dup_block / quota_skip / make_cap mean nothing went out. kind/via (DESIGN §7.1): the posted-fixture record's kind and path — kickoffTick passes ("ko","detector"), mcPublish passes its kind + ("manual"|"mustcover").
  const okb = await bufferPost(env, ar, image);
  if (okb === true) { try { const psc = parseScore(ar); await postFixtureRecord(env, { fmId: ev && String(ev.id || "").startsWith("fm") ? String(ev.id).slice(2) : null, home: ev?.home || "", away: ev?.away || "", day: ev?.date ? ymd(new Date(ev.date)) : ymd(new Date()), league: ev?.lgName || "", kind, score: psc ? psc.hs + "-" + psc.as : "", postId: "", actor: via, via }); } catch {} if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} } return { via: "chain:" + (LAST_VIA || "?") }; }
  if (okb) return { via: String(okb) }; // guard_block / dup_block / quota_skip: nothing went out, no Make fallback
  const mon = "count:" + new Date().toISOString().slice(0, 7);
  const n = parseInt((await env.STATE.get(mon)) || "0");
  const apk = "apcount:" + new Date().toISOString().slice(0, 7);
  const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && (n >= parseInt(env.MONTHLY_CAP || "480") || await zernioCapped(env)) && parseInt((await env.STATE.get(apk)) || "0") < 900)); // v91: AP fires on the Zernio DAILY cap too, not only the monthly cap
  if (useAP) {
    await env.STATE.delete("aptest");
    await env.STATE.put(apk, String(parseInt((await env.STATE.get(apk)) || "0") + 1), { expirationTtl: 3456000 });
    await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: ar.slice(0, 120) }), { expirationTtl: 604800 });
    let apRes = { accepted: false, postId: null }; try { apRes = await makeAccept(env, env.AP_WEBHOOK, { target_page: "Kahwa sports", text: ar, image_url: image }); } catch { apRes = { accepted: false, postId: null }; }
    if (!apRes.accepted) return { via: "ap_failed" }; // webhook refused: no post claimed
    await guardLog(env, "ko_ap_accepted", ar, ["ko"]); // ActivePieces took the payload (webhook 2xx only) — Facebook delivery NOT verified; the KO is recorded as handed off, not posted
    return { via: "ap_accepted" };
  }
  if (n >= parseInt(env.MONTHLY_CAP || "480")) return { via: "make_cap" }; // Make free = 1000 ops/month, 2 ops per post
  await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
  let mkRes = { accepted: false, postId: null }; try { mkRes = await makeAccept(env, env.MAKE_WEBHOOK, { message: ar, image, source: "espn:" + ev.id }); } catch { mkRes = { accepted: false, postId: null }; }
  if (!mkRes.accepted) { await env.STATE.put(mon, String(n), { expirationTtl: 3456000 }); return { via: "make_failed" }; } // webhook refused: refund the monthly count, do NOT claim a post
  await guardLog(env, "ko_make_accepted", ar, ["ko"]); // Make took the payload (webhook 2xx only) — Facebook delivery NOT verified; the KO is recorded as handed off, not posted
  if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} }
  return { via: "make_accepted" };
}
function fmKoEvent(L, e) { // 2026-11-21 (Egypt wiring): map a fotmobDay event to the kickoffTick event shape (date ISO + lgName). Pure; null when the event has no teams or no KO time.
  if (!e || !e.home || !e.away || !e.ko) return null;
  return { id: e.id, date: new Date(e.ko).toISOString(), st: e.st, stName: "", stDetail: "", home: e.home, away: e.away, lgName: LG_EN[L.k] || L.k };
}
async function kickoffTick(env, dry = false) { // poll today's popular matches, fire ONE kickoff post per match on the pre -> in flip; returns [{lg, id, home, away, ko, prev, state, why, ...}]
  const out = [];
  if (env.KO_DETECT === "false") return out;
  const now = Date.now();
  const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const seen = new Set();
  const fmStarted = await fmStartedSet(env, days); // v86: FotMob fast KO detection — ESPN's status flip lags ~3-5 min behind the whistle (Niger-Morocco KO 21:06, 6 min late); FotMob's status.started flips with the live clock (~1 min). An ESPN-"pre" match whose FotMob twin is started counts as "in" below, so koDecide fires the flip on the first tick after the whistle.
  // DO-quota batching (2026-11-19): collect every event first, then prefetch ALL match-state keys in ~2 kc_mget calls (chunked ≤128 inside fill) instead of one DO call per match. The scoreboard caches (kosb:) are prefetched the same way, so koFetchDay reads from the memo.
  if (env.STATE.prefetch) await env.STATE.prefetch(ESPN_LG.filter((x) => !x.src).flatMap((L) => days.map((d) => `kosb:${L.k}:${d}`)));
  const _byLeague = []; // [{L, items:[{e, key}]}] in the original league/day/event order
  for (const L of ESPN_LG.filter((x) => !x.src)) {
    let evs = [];
    for (const d of days) evs.push(...(await koFetchDay(env, L.k, d)));
    const items = [];
    for (const e of evs) { const key = koKey(e); if (seen.has(key)) continue; seen.add(key); items.push({ e, key }); }
    _byLeague.push({ L, items });
  }
  // 2026-11-21 (Egypt wiring): FotMob-only leagues (src:"fotmob" — Saudi + Egypt)
  // have no ESPN scoreboard, so the loop above never sees them. fotmobDay
  // returns the same pre/in/post shape; map each event to the kickoffTick
  // shape and feed it through the SAME koDecide / koGatePass / koCaption /
  // koPublish flow below. One fotmobDay call per league for today's Algiers
  // day (it already covers yesterday's late matches internally, and the KO
  // window is 30 min — MAX_AGE_MS). Saudi joins as a RESCUE path: the feed
  // actor remains first, the shared-KO claim keeps exactly-once, and the new
  // koGatePass Saudi branch keeps the both-big rule. Cup keys are NOT in
  // ESPN_LG, so no cup KO reaches here (same as today — cup KOs stay feed-only).
  for (const L of ESPN_LG.filter((x) => x.src === "fotmob")) {
    let evs = [];
    try { evs = await fotmobDay(env, L.k, t2ymdDZ(now)); } catch { evs = []; }
    if (!evs) evs = [];
    const items = [];
    for (const e of evs) { const m = fmKoEvent(L, e); if (!m) continue; const key = koKey(m); if (seen.has(key)) continue; seen.add(key); items.push({ e: m, key }); }
    _byLeague.push({ L, items });
  }
  if (env.STATE.prefetch) await env.STATE.prefetch(_byLeague.flatMap((x) => x.items.map((i) => i.key)));
  for (const { L, items } of _byLeague) {
    for (const { e, key } of items) {
      if (e.st === "pre" && fmStarted.has(teamKey(e.home || "").k + "|" + teamKey(e.away || "").k)) e.st = "in"; // v86: FotMob says live — override ESPN's lagging "pre" so the KO fires now, not 5 min late
      let prev = null; try { prev = await env.STATE.get(key); } catch {}
      let d = koDecide(prev, e, now);
      if (!d.fire && d.why === "first_seen_in") { // lineup->coverage: the pre->in flip was missed (first seen already "in") but the lineup promised coverage — fire the kickoff anyway (applies in dry mode too, so dry-run previews live behaviour; the state claim and publish stay gated on !dry)
        try { const mc = await mcGet(env, ymd(new Date(e.date)), String(e.id)); if (mc) d = { fire: true, next: "in", why: "mustcover_first_seen_in" }; } catch {}
      }
      if (!d.fire && d.why === "already_in") { // 2026-11-17 (radical, v76): a started match with NO kickoff post — the feed swallowed it (or the cap ate it) — rescue it while it is still fresh. Exactly-once is kept by the shared-KO claim below: if the feed already posted it, the claim fails and this is a no-op. Applies in dry mode too, so dry-run previews live behaviour.
        const koMs0 = Date.parse(e.date);
        // 2026-11-26 (Boca–Rivadavia): a PLAYOFF tie gets the 90-min rescue window (PLAYOFF_KO_MAX_AGE_MS) so a deploy landing after the 30-min MAX_AGE still recovers the KO by itself. The lookup runs only when the age is already past 30 min (a fresh rescue pays no fetch); regular ties keep 30 min.
        let ageCap = MAX_AGE_MS;
        if (!Number.isNaN(koMs0) && now - koMs0 > MAX_AGE_MS && now - koMs0 <= PLAYOFF_KO_MAX_AGE_MS && await koArgPlayoff(env, e)) ageCap = PLAYOFF_KO_MAX_AGE_MS;
        if (!Number.isNaN(koMs0) && now - koMs0 <= ageCap) d = { fire: true, next: "in", why: "rescue_no_ko" };
      }
      if (d.fire) { // STEP 5 (radical fix, design §8 step 5): truth-first — the detector fires only when FotMob says the fixture is live. A postponed/cancelled/suspended/abandoned fixture parks as "dead" (terminal, never re-fires) + blocklist; a not-started/absent/unknown fixture is held (no state claim, retry next tick); a finished fixture is stale (skip, bounded by MAX_AGE). "dead" parking stays as a second signal. System paths (detector/mustCover) write the blocklist but do NOT decrement actor trust — trust quarantines feed actors, not the system's own recovery paths.
        let tKo = null;
        try { tKo = await fixtureTruth(env, { home: e.home, away: e.away, league: e.lgName || L.k, actor: "espn", lgKey: L.k }); } catch { tKo = null; }
        if (tKo && TRUTH_DROP_STATES.includes(tKo.state)) {
          if (!dry) { try { await truthBlockWrite(env, { fmId: tKo.fmId, home: e.home, away: e.away, day: ymd(new Date(e.date)), reason: tKo.state, actor: "espn" }); } catch {} }
          try { await guardLog(env, "truth_" + tKo.state, `${e.home} vs ${e.away} — ${e.lgName || L.k} :: detector KO refused, fixture ${tKo.state}`, ["espn", "fm" + (tKo.fmId || "?")]); } catch {}
          d = { fire: false, next: "dead", why: "truth_" + tKo.state };
        } else if (tKo && TRUTH_HOLD_STATES.includes(tKo.state)) {
          d = { fire: false, next: prev, why: "truth_" + tKo.state };
        } else if (tKo && tKo.state === "finished") {
          d = { fire: false, next: prev, why: "truth_finished" };
        }
      }
      if (!dry && d.next !== prev) { try { if (env.STATE.putBatched) await env.STATE.putBatched(key, d.next, { expirationTtl: KO_STATE_TTL }); else await env.STATE.put(key, d.next, { expirationTtl: KO_STATE_TTL }); } catch {} } // claim the new state first: exactly-once across ticks (a capped/refused KO is dropped, like a late feed event — never queued); batched via kc_mput, flushed by kvFlush — the shared-KO kc_claim below is the real exactly-once guard
      const base = { lg: L.k, id: e.id, home: e.home, away: e.away, ko: e.date, prev: prev || null, state: e.st, why: d.why };
      if (!d.fire) { out.push({ ...base, skip: d.why }); continue; }
      // 2026-11-26 (Boca–Rivadavia): attach the playoff signal BEFORE the freshness + gate checks — the flip / mustcover_first_seen_in paths never pass the rescue block above, so without this the gate below still sees no signal. Memoised on the event: a rescued tie resolved it already, no second fetch; non-Argentine ties resolve to false without a fetch.
      if (e.isPlayoff === undefined) { try { await koArgPlayoff(env, e); } catch { e.isPlayoff = false; } }
      const koMs = Date.parse(e.date); // the flip: pre -> in. Freshness first (MAX_AGE, like run__0's feed events).
      const ageCap = e.isPlayoff ? PLAYOFF_KO_MAX_AGE_MS : MAX_AGE_MS; // playoff KO: 90 min (a late deploy still recovers it); regular: 30 min, unchanged
      if (Number.isNaN(koMs) || now - koMs > ageCap) { out.push({ ...base, skip: "stale" }); continue; }
      if (koMs - now > 5 * 60000) { out.push({ ...base, skip: "future" }); continue; }
      const gate = koGatePass(e, e.lgName);
      if (gate) { out.push({ ...base, skip: gate }); continue; }
      // 2026-11-17 (v76, radical): the old ENABLED gate is REMOVED — it killed the reliable ESPN kickoff route while ENABLED='false' (Togo-Algeria KO lost 17:00). koPublish tries the chain (Buffer/Zernio) first and Make second, so no Make dependency is assumed; staleness is already guarded by MAX_AGE above and exactly-once by the state claim + shared-KO claim below. ENABLED itself is NOT flipped (separate decision).
      const top = isTopMatch(e.home, e.away), arab = CX_ARAB_NT.test(e.home) || CX_ARAB_NT.test(e.away);
      CAP_TIER = top ? "B" : "C"; // TOP kickoff = tier B, like run__0 (FB_CAP-2); others tier C (DAILY_CAP)
      if (!dry && !(await dayCap(env, top))) { CAP_TIER = ""; out.push({ ...base, skip: "cap" }); continue; }
      CAP_TIER = "";
      let ar = koCaption(e, L.ar);
      if (!ar) { await capUndo(env); out.push({ ...base, skip: "bad_name" }); continue; } // safety net: mangled team name — drop, do not publish
      try { ar = tagify(await resolve(ar, env)); } catch { await capUndo(env); out.push({ ...base, skip: "resolve_fail" }); continue; }
      if (isBanned(ar)) { await capUndo(env); out.push({ ...base, skip: "banned" }); continue; }
      let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/ko.jpg`;
      const card = { home: tr(e.home), away: tr(e.away), hs: "0", as: "0", sub: L.ar, lg: L.ar, dt: koDtLine(), homeEn: e.home, awayEn: e.away, lgEn: e.lgName || L.k, caf: CAF_NAME_KEY[String(e.lgName || "").trim()] || false };
      try {
        for (const k of ["home", "away", "sub"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, "");
        if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, "espn");
        image = await cardImageFor(env, "ko", card, "espn", dry, null, ar); // 2026-11-24 emerald swap (cardImageFor owns the flip + loud-fail)
        if (!image && !dry) { try { await guardLog(env, "post_text_only", ar, ["espn", "ko"]); } catch {} } // 2026-11-25: a post going out text-only must be loud in the guard log, never silent
      } catch (e) { image = ""; try { await guardLog(env, "card_build_throw", ar, ["espn", "ko", String(e && e.message || e).slice(0, 80)]); } catch {} } // 2026-11-25: never keep the corrupt /img/ko.jpg fallback — text-only + loud log instead
      if (dry) { out.push({ ...base, dry: true, message: ar, image }); continue; }
      const prevCrit = CLAIM_CRIT; CLAIM_CRIT = !!top; // KV guard v2: TOP events still go out if every dedupe store is down
      let claimed = false;
      try { claimed = await claimOnce(env, "ev:" + (await sha16(evKey("ko", ar))), 30 * 60, "espn"); } catch { claimed = false; } // 2026-11-25 (Sabah FA/FK split): the caption key is a THIRD coincident guard — the feed claims ev: for its KO (run__0) and the detector never did, so a split shared key left nothing in common. koCaption + resolve + tagify produce the same first line the feed claims ("🔔 انطلاق المباراة: صباح ضد برشلونة"), so the same ev: key coincides. 30 min TTL, like the feed's non-goal ev: claim.
      if (!claimed) { await capUndo(env); try { await guardLog(env, "dup_event", ar, ["espn"]); } catch {} out.push({ ...base, skip: "dup_event" }); continue; }
      try { claimed = await claimOnce(env, koSharedKey(e.home, e.away, ymd(new Date(e.date))), 6 * 3600, "espn"); } catch { claimed = false; } // 2026-11-16 (radical): shared KO dedupe — the feed may already have posted this match (Somalia-Ghana 2x). Match-identity key.
      if (!claimed) { await capUndo(env); out.push({ ...base, skip: "dup_shared" }); continue; }
      let detFm = null; // 2026-11-25 (Sabah FA/FK split): canonical FotMob-id KO key — the feed claims the same key (run__0). Team-only lookup (wantKey ""): FotMob's UCL league is bare "Champions League" — before the 2026-11-26 fmLgKey fix it mapped to "", so a league filter would never resolve it; the pair key above already carries the same league-blind risk, and both paths resolve the same id for the same pair. The day bundle is cached per tick (fmStartedSet fetched it), so this is one in-memory scan, zero extra fetches.
      try { detFm = await fmFindMatch(env, { home: e.home, away: e.away }, ""); } catch {}
      if (detFm) {
        try { claimed = await claimOnce(env, koFmKey(ymd(new Date(e.date)), detFm), 6 * 3600, "espn"); } catch { claimed = false; }
        if (!claimed) { await capUndo(env); try { await guardLog(env, "dup_ko_shared", ar, ["espn", "fm" + detFm]); } catch {} out.push({ ...base, skip: "dup_shared" }); continue; } // the feed already posted this match (its fm claim) — the pair key stays held, like a ko:fire dup below
      }
      try { claimed = await claimOnce(env, "ko:fire:" + ymd(new Date(e.date)) + ":" + e.id, 6 * 3600, "espn"); } catch { claimed = false; }
      CLAIM_CRIT = prevCrit;
      if (!claimed) { await capUndo(env); out.push({ ...base, skip: "dup" }); continue; } // two isolates racing the same flip: the atomic DO claim lets exactly one through
      let res = null;
      try { res = await koPublish(env, ar, image, top, e, "ko", "detector"); } catch { res = null; }
      if (!res || res.via === "guard_block" || res.via === "dup_block" || res.via === "quota_skip" || res.via === "make_cap" || res.via === "make_failed" || res.via === "ap_failed") { await capUndo(env); out.push({ ...base, skip: res ? res.via : "publish_fail" }); continue; }
      if (res.via === "make_accepted" || res.via === "ap_accepted") { out.push({ ...base, posted: false, via: res.via, message: ar, image }); continue; } // webhook accepted (2xx only), Facebook delivery NOT verified — honest record, not posted; no foRecord (the failover must not re-post a handed-off KO); the KO claims stay held so it cannot re-fire
      if (!dry) await foRecord(env, { uri: "espn:" + e.id, actor: "espn", kind: "ko", eventTime: e.date, message: ar.split("\n")[0], full: ar, image, seenAt: new Date().toISOString() }); // failover: same record run__0 keeps for feed KOs
      out.push({ ...base, posted: true, via: res.via, message: ar, image });
    }
  }
  return out;
}


// ===== NBA leg (2026-11-24, Momo: "طبق الامر") — RESULTS ONLY, never in-game =====
// Per-phase model (PLAN.md §1/§6) is law: regular season + Round 1 = ONE nightly
// summary 09:00 CET (08:00 UTC); NBA Cup knockout + Play-In + conf semis + conf
// finals + Finals = 1 post per game, Final status only. All-Star 21 Feb 2027 NOT covered.
// Source: ESPN NBA scoreboard, same shape as the soccer scoreboard (espnEvents /
// koFetchDay): events[].competitions[0].status.type.{name,state,detail},
// competitors[].team.{id,displayName}, competitors[].score,
// competitors[].leaders[] (name "points" -> leaders[0].athlete.{displayName,fullName}, value),
// event.season.{type (2 regular / 3 post-season), slug},
// competitions[0].series.{summary, completed, totalCompetitions, competitors:[{id, wins}]}.
// Verified live 24 Nov 2026: 20261123 = 10 finished, 20261124 = 3 scheduled,
// 20260418 (playoffs) = 4 finished WITH series info. The regular-season payload
// has NO series object — the KV-counted fallback below covers that case.
// GUARD NOTE: guardText() blocks ANY Latin letter in a caption (#NBA is NOT in
// TG_LATIN_ALLOW), so NBA captions are Arabic-only: team names from NBA_AR,
// scorer names via translitName(), Arabic hashtags only (#مع_قهوة_سبور #كرة_السلة).
// Kill-switch: NBA_ON="false" disables both ticks (absent = on). ENABLED/DRY_RUN
// and the daily cap are respected exactly like the football FT path — never bypassed.
// Cards are OUT of scope here (other AI delivers the templates): nbaCardUrl() is
// the single slot; while EM_BASE has no nba_* entry it returns "" and the tick
// posts text-only + guardLog "nba_card_missing". NEVER a legacy football card.
const NBA_AR = { "Atlanta Hawks": "أتلانتا هوكس", "Boston Celtics": "بوسطن سيلتيكس", "Brooklyn Nets": "بروكلين نتس", "Charlotte Hornets": "تشارلوت هورنتس", "Chicago Bulls": "شيكاغو بولز", "Cleveland Cavaliers": "كليفلاند كافالييرز", "Dallas Mavericks": "دالاس مافريكس", "Denver Nuggets": "دنفر ناغتس", "Detroit Pistons": "ديترويت بيستونز", "Golden State Warriors": "غولدن ستايت ووريورز", "Houston Rockets": "هيوستن روكتس", "Indiana Pacers": "إنديانا بيسرز", "LA Clippers": "لوس أنجلوس كليبرز", "Los Angeles Lakers": "لوس أنجلوس ليكرز", "Memphis Grizzlies": "ممفيس غريزليز", "Miami Heat": "ميامي هيت", "Milwaukee Bucks": "ميلووكي باكس", "Minnesota Timberwolves": "مينيسوتا تمبروولفز", "New Orleans Pelicans": "نيو أورليانز بيليكانز", "New York Knicks": "نيويورك نيكس", "Oklahoma City Thunder": "أوكلاهوما سيتي ثاندر", "Orlando Magic": "أورلاندو ماجيك", "Philadelphia 76ers": "فيلادلفيا سفنتي سيكسرز", "Phoenix Suns": "فينيكس صنز", "Portland Trail Blazers": "بورتلاند تريل بليزرز", "Sacramento Kings": "ساكرامنتو كينغز", "San Antonio Spurs": "سان أنطونيو سبيرز", "Toronto Raptors": "تورونتو رابتورز", "Utah Jazz": "يوتا جاز", "Washington Wizards": "واشنطن ويزاردز" };
const NBA_CARD_SUMMARY = "kahwa_emerald_nba_summary"; // summary template slot (other AI delivers)
const NBA_CARD_MATCH = "kahwa_emerald_nba_match"; // match template slot (other AI delivers)
const NBA_PHASE_AR = { "cup-qf": "ربع نهائي الكأس", "cup-sf": "نصف نهائي الكأس", "cup-f": "نهائي الكأس", "playin": "البلاي إن", "conf-semi": "نصف نهائي المؤتمر", "conf-final": "نهائي المؤتمر", "finals": "النهائي الكبير" }; // Arabic-only: guardText() blocks ANY Latin letter, so no "NBA" anywhere in caption text
const NBA_PER_GAME = new Set(["cup-qf", "cup-sf", "cup-f", "playin", "conf-semi", "conf-final", "finals"]); // phases with 1 post per game (Final only)
const NBA_PHASES = [["cup-qf", "20261204", "20261205"], ["cup-sf", "20261208", "20261209"], ["cup-f", "20261211", "20261211"], ["playin", "20270413", "20270416"], ["round1", "20270417", "20270502"], ["conf-semi", "20270503", "20270518"], ["conf-final", "20270519", "20270602"], ["finals", "20270603", "20270619"]]; // PLAN.md §6 date table (conf-semi/final windows are the plan's ~dates)
function nbaDayStr(date) { // "YYYYMMDD" | "YYYY-MM-DD" | Date -> "YYYYMMDD", "" when unparseable
  if (date instanceof Date) return ymd(date);
  const s = String(date || "").trim();
  if (/^\d{8}$/.test(s)) return s;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + m[2] + m[3];
  const t = Date.parse(s); if (!Number.isNaN(t)) return ymd(new Date(t));
  return "";
}
function nbaPhase(date) { // pure date classifier; ESPN season type is secondary only (never consulted here)
  const d = nbaDayStr(date); if (!d) return "off";
  if (d === "20270221") return "off"; // All-Star — NOT covered
  for (const [ph, a, b] of NBA_PHASES) if (d >= a && d <= b) return ph;
  if (d >= "20261020" && d <= "20270411") return "regular";
  return "off";
}
function nbaParseEvent(e) { // ESPN scoreboard event -> flat game record; null when unusable; never throws
  try {
    const c = e.competitions?.[0]; if (!c) return null;
    const cs = c.competitors || [];
    const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
    if (!h || !a) return null;
    // 2026-11-26 (NBA scorer team check — HARDENING, not a bug fix): the
    // 25 Nov night looked crossed to stale eyes (Giannis listed under
    // Miami, Herro under Milwaukee) but was TRUE — the 22 Jun 2026
    // Giannis<->Herro blockbuster trade (official 6 Jul 2026) moved both.
    // The in-payload proof is athlete.team.id: it matched the competitor
    // on all 18 leaders that night. Trust the leaders shortcut ONLY when
    // the athlete's team agrees with the competitor it sits under. On a
    // contradiction the side's leader is dropped (fail-closed: the score
    // line still posts, the scorer line is omitted) and the game is
    // flagged (topDropped) for the guard log. A missing team id is
    // accepted (older payload shape) — only a contradiction drops.
    const topOf = (comp) => { const L = (comp.leaders || []).find((x) => x.name === "points"); const l = L?.leaders?.[0]; if (!l?.athlete) return null; const nm = l.athlete.displayName || l.athlete.fullName || ""; const pts = Math.round(Number(l.value ?? l.displayValue) || 0); const tid = l.athlete.team?.id; if (tid != null && tid !== "" && String(tid) !== String(comp.team?.id || "")) return { dropped: true, name: nm, pts }; return { name: nm, pts }; };
    const ht = topOf(h), at = topOf(a);
    const dropped = [ht, at].filter((x) => x && x.dropped).map((x) => ({ name: x.name, pts: x.pts }));
    const htOk = ht && !ht.dropped ? ht : null, atOk = at && !at.dropped ? at : null;
    // Fail-closed: ANY dropped leader voids the game's scorer entirely —
    // naming the #2 scorer as the game-high would itself be wrong (the
    // dropped side's true leader is unknown — its slot holds a foreign star).
    const top = dropped.length ? null : ((!htOk && !atOk) ? null : (!atOk || (htOk && htOk.pts >= atOk.pts)) ? { ...htOk, team: h.team?.displayName || "" } : { ...atOk, team: a.team?.displayName || "" });
    const sr = c.series || null;
    return { id: String(e.id), date: e.date || "", st: e.status?.type?.state || c.status?.type?.state || "", stName: e.status?.type?.name || c.status?.type?.name || "", stDetail: e.status?.type?.detail || c.status?.type?.detail || "", home: h.team?.displayName || "", away: a.team?.displayName || "", homeId: String(h.team?.id || ""), awayId: String(a.team?.id || ""), hs: parseInt(h.score, 10) || 0, as: parseInt(a.score, 10) || 0, ot: /OT/i.test(c.status?.type?.detail || ""), seasonType: e.season?.type ?? null, top, topDropped: dropped.length ? dropped : null, series: sr ? { summary: sr.summary || "", completed: !!sr.completed, total: sr.totalCompetitions || 7, wins: (sr.competitors || []).map((x) => ({ id: String(x.id), wins: Number(x.wins) || 0 })) } : null };
  } catch { return null; }
}
async function nbaFetchDay(env, day) { // ESPN NBA scoreboard for one US date (YYYYMMDD); 60 s cache under nbasb:; never throws
  const d = nbaDayStr(day) || ymd(new Date());
  const key = `nbasb:${d}`;
  try { const c = await env.STATE.get(key, "json"); if (c) return c; } catch {}
  let ev = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${d}`, EH)).json();
    ev = (j.events || []).map((e) => nbaParseEvent(e)).filter(Boolean);
    try { await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: 60 }); } catch {}
  } catch {}
  return ev;
}
function nbaSeriesId(g) { if (!g.homeId || !g.awayId) return ""; return [g.homeId, g.awayId].sort().join("-"); }
function nbaSeriesText(g, hw, aw, completed) { // Arabic series line from win counts; "" when unusable
  const hAr = NBA_AR[g.home] || "", aAr = NBA_AR[g.away] || ""; if (!hAr || !aAr) return "";
  if (completed) { const wAr = hw > aw ? hAr : aAr; return `${wAr} يحسم السلسلة ${Math.max(hw, aw)}–${Math.min(hw, aw)}`; }
  if (hw === aw) return `السلسلة متعادلة ${hw}–${aw}`;
  const leadAr = hw > aw ? hAr : aAr; return `${leadAr} يتقدم ${Math.max(hw, aw)}–${Math.min(hw, aw)} في السلسلة`;
}
async function nbaSeriesLine(env, g, phase, includeThis) { // series standing: ESPN series wins win; else KV-counted fallback (read-only here — nbaSeriesRecord writes after a successful post). Cup/Play-In are single-elimination: no series line.
  if (phase === "cup-qf" || phase === "cup-sf" || phase === "cup-f" || phase === "playin") return "";
  if (g.series && Array.isArray(g.series.wins) && g.series.wins.length === 2) {
    const byId = Object.fromEntries(g.series.wins.map((x) => [x.id, x.wins]));
    return nbaSeriesText(g, byId[g.homeId] ?? 0, byId[g.awayId] ?? 0, g.series.completed);
  }
  const sid = nbaSeriesId(g); if (!sid) return "";
  let rec = null; try { rec = JSON.parse((await env.STATE.get("nba:series:" + sid)) || "null"); } catch {}
  let hw = (rec?.wins?.[g.homeId]) || 0, aw = (rec?.wins?.[g.awayId]) || 0;
  if (includeThis && Number.isFinite(g.hs) && Number.isFinite(g.as) && g.hs !== g.as) { if (g.hs > g.as) hw++; else aw++; }
  if (!hw && !aw) return "";
  return nbaSeriesText(g, hw, aw, false);
}
async function nbaSeriesRecord(env, g) { // KV-counted fallback: record this FT win under nba:series:<idA-idB> (30d TTL). Called only after a successful post, only when ESPN gave no series.
  const sid = nbaSeriesId(g); if (!sid) return;
  if (!Number.isFinite(g.hs) || !Number.isFinite(g.as) || g.hs === g.as) return;
  let rec = null; try { rec = JSON.parse((await env.STATE.get("nba:series:" + sid)) || "null"); } catch {}
  rec = rec || { ids: [g.homeId, g.awayId].sort(), wins: {} };
  const wk = g.hs > g.as ? g.homeId : g.awayId;
  rec.wins[wk] = (rec.wins[wk] || 0) + 1;
  try { await env.STATE.put("nba:series:" + sid, JSON.stringify(rec), { expirationTtl: 30 * 86400 }); } catch {}
}
function nbaScorerAr(g) { // top scorer name transliterated to Arabic; "" when unknown (caption omits the name, keeps the points only where the caller allows)
  if (!g.top || !g.top.pts) return "";
  const nm = translitName(g.top.name || "").trim();
  return (!nm || /[A-Za-z]/.test(nm)) ? "" : nm;
}
function nbaSummaryLine(g, seriesLine) { // winner-first result line, e.g. "ممفيس 117–111 تشارلوت (جيروم 29 نقطة)"
  const hAr = NBA_AR[g.home], aAr = NBA_AR[g.away];
  const homeWon = g.hs > g.as;
  const wAr = homeWon ? hAr : aAr, lAr = homeWon ? aAr : hAr;
  const ws = homeWon ? g.hs : g.as, ls = homeWon ? g.as : g.hs;
  let s = `${wAr} ${ws}–${ls} ${lAr}`;
  if (g.ot) s += " (بعد التمديد)";
  const nm = nbaScorerAr(g); if (nm) s += ` (${nm} ${g.top.pts} نقطة)`;
  if (seriesLine) s += ` — ${seriesLine}`;
  return s;
}
function nbaSummaryCaption(games, lines) { // all results + top scorer per game + night star; Arabic only
  if (!games.length || !lines.length) return "";
  let star = null;
  for (const g of games) if (g.top && g.top.pts && (!star || g.top.pts > star.pts)) star = { ...g.top };
  const out = ["🏀 نتائج كرة السلة الأمريكية الليلة:", ...lines];
  if (star) { const nm = nbaScorerAr({ top: star }); const tAr = NBA_AR[star.team] || ""; if (nm) out.push(`🌟 نجم الليلة: ${nm} — ${star.pts} نقطة${tAr ? " مع " + tAr : ""}.`); }
  out.push("#مع_قهوة_سبور #كرة_السلة");
  return out.join("\n");
}
function nbaGameCaption(g, phase, seriesLine) { // result + series standing + top scorer; champion angle on the clincher
  const hAr = NBA_AR[g.home], aAr = NBA_AR[g.away]; if (!hAr || !aAr) return "";
  const homeWon = g.hs > g.as;
  const wAr = homeWon ? hAr : aAr, lAr = homeWon ? aAr : hAr;
  const ws = homeWon ? g.hs : g.as, ls = homeWon ? g.as : g.hs;
  const ot = g.ot ? " بعد التمديد" : "";
  const ph = NBA_PHASE_AR[phase] || "NBA";
  const clinch = !!(g.series && g.series.completed);
  const result = `${wAr} يفوز على ${lAr} ${ws}–${ls}${ot} في ${ph}.`;
  const lines = [];
  if (phase === "cup-f" && clinch) lines.push(`🏀 ${wAr} بطل الكأس!`, result);
  else if (phase === "finals" && clinch) lines.push(`🏀 ${wAr} بطل الدوري الأمريكي!`, result);
  else lines.push(`🏀 ${result}`);
  if (seriesLine) lines.push(`السلسلة: ${seriesLine}.`);
  const nm = nbaScorerAr(g); if (nm) lines.push(`🌟 ${nm} — ${g.top.pts} نقطة.`);
  lines.push("#مع_قهوة_سبور #كرة_السلة");
  return lines.join("\n");
}
function nbaCardUrl(kind, card) { // the ONE card slot. Builds via the existing emerald path; the nba_* templates do not exist yet (other AI delivers them), so emeraldCardUrl() throws "no template" today and this returns "" — the tick then posts text-only. NEVER a legacy football kind, NEVER a broken image (the tick verifies with firstGoodImage).
  const slot = kind === "summary" ? NBA_CARD_SUMMARY : kind === "match" ? NBA_CARD_MATCH : "";
  if (!slot) return "";
  try { return emeraldCardUrl(kind === "summary" ? "nba_summary" : "nba_match", card || {}); } catch { return ""; }
}
async function nbaPost(env, caption, kind, card, evId, dry) { // publish via the existing koPublish chain (buffer > zernio > woop > hermoso > shapeless, then Make). Any card failure/missing template -> text-only + guardLog "nba_card_missing".
  let image = "";
  if (!dry) {
    try { const u = nbaCardUrl(kind, card); if (u) image = await firstGoodImage([u]); } catch { image = ""; }
    if (!image) await guardLog(env, "nba_card_missing", String(caption).slice(0, 120), [kind, kind === "summary" ? NBA_CARD_SUMMARY : NBA_CARD_MATCH]);
  }
  if (dry) return { posted: false, dry: true, image, caption };
  let res = null;
  try { res = await koPublish(env, caption, image, false, { id: evId || "nba" }); } catch { res = null; }
  if (!res || res.via === "guard_block" || res.via === "dup_block" || res.via === "quota_skip" || res.via === "make_cap" || res.via === "make_failed" || res.via === "ap_failed") return { posted: false, via: res ? res.via : "publish_fail", image };
  return { posted: true, via: res.via, image };
}
async function nbaSummaryTick(env, opts = {}) { // 09:00 CET summary (08:00 UTC slot): the US night that just ended (US date = CET date - 1 at 09:00 CET = UTC date - 1). 0 finished games -> no post. Games already posted per-game (nba:ft:<id>) are skipped. Regular + Round 1 only.
  const out = [];
  const dry = !!opts.dry;
  const now = opts.now || Date.now();
  if (!dry && env.NBA_ON === "false") return out;
  if (!dry && env.ENABLED !== "true") { out.push({ skip: "disabled" }); return out; }
  const usDay = nbaDayStr(opts.day) || ymd(new Date(now - 86400000));
  const phase = nbaPhase(usDay);
  if (phase === "off") { out.push({ day: usDay, skip: "off" }); return out; }
  if (NBA_PER_GAME.has(phase)) { out.push({ day: usDay, phase, skip: "per_game_phase" }); return out; }
  let games = [];
  try { games = await nbaFetchDay(env, usDay); } catch { games = []; }
  const finals = (games || []).filter((g) => g && g.st === "post" && Number.isFinite(g.hs) && Number.isFinite(g.as));
  if (!finals.length) { out.push({ day: usDay, phase, skip: "no_games" }); return out; }
  const fresh = [];
  for (const g of finals) { let claimed = false; try { claimed = !!(await env.STATE.get("nba:ft:" + g.id)); } catch {} if (!claimed) fresh.push(g); }
  if (!fresh.length) { out.push({ day: usDay, phase, skip: "all_posted_per_game" }); return out; }
  const known = fresh.filter((g) => NBA_AR[g.home] && NBA_AR[g.away]);
  if (!known.length) { out.push({ day: usDay, phase, skip: "bad_name" }); return out; }
  const lines = [];
  for (const g of known) lines.push(nbaSummaryLine(g, await nbaSeriesLine(env, g, phase, false)));
  const caption = nbaSummaryCaption(known, lines);
  if (!caption) { out.push({ day: usDay, phase, skip: "bad_caption" }); return out; }
  if (dry) { out.push({ day: usDay, phase, dry: true, games: known.length, caption, image: "" }); return out; }
  let claimedSum = false;
  try { claimedSum = await claimOnce(env, "nba:summary:" + usDay, 2 * 86400, "1"); } catch { claimedSum = false; }
  if (!claimedSum) { out.push({ day: usDay, phase, skip: "dup_summary" }); return out; }
  if (!(await dayCap(env, false))) { await unclaim(env, "nba:summary:" + usDay).catch(() => {}); out.push({ day: usDay, phase, skip: "cap" }); return out; }
  for (const g of known) if (g.topDropped) { try { await guardLog(env, "nba_scorer_team_mismatch", `${g.home} vs ${g.away}: dropped scorer ${g.topDropped.map((x) => `${x.name} ${x.pts}`).join(", ")} (athlete team != game team)`, [usDay]); } catch {} } // 2026-11-26: one line per dropped scorer, post-time only
  const r = await nbaPost(env, caption, "summary", { lg: "NBA", games: known.length, day: usDay }, "nba-summary-" + usDay, false);
  if (!r.posted) { await capUndo(env); await unclaim(env, "nba:summary:" + usDay).catch(() => {}); out.push({ day: usDay, phase, skip: r.via || "publish_fail", caption }); return out; }
  out.push({ day: usDay, phase, posted: true, via: r.via, games: known.length, caption, image: r.image });
  return out;
}
async function nbaGameTick(env, opts = {}) { // per-game FT trigger (Cup knockout / Play-In / conf semis / conf finals / Finals): Final status only, claimOnce "nba:ft:<id>", caption = result + series standing + top scorer. Runs on the per-minute tick; never posts live/quarter scores.
  const out = [];
  const dry = !!opts.dry;
  const now = opts.now || Date.now();
  if (!dry && env.NBA_ON === "false") return out;
  if (!dry && env.ENABLED !== "true") { out.push({ skip: "disabled" }); return out; }
  const days = opts.day ? [nbaDayStr(opts.day)] : [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const seen = new Set();
  for (const d of days) {
    let games = [];
    try { games = await nbaFetchDay(env, d); } catch { games = []; }
    for (const g of (games || [])) {
      if (!g || seen.has(g.id)) continue; seen.add(g.id);
      const phase = nbaPhase(d);
      const base = { id: g.id, day: d, phase, home: g.home, away: g.away };
      if (phase === "off" || !NBA_PER_GAME.has(phase)) { out.push({ ...base, skip: phase === "off" ? "off" : "summary_phase" }); continue; }
      if (g.st !== "post") { out.push({ ...base, skip: "not_final" }); continue; }
      if (!Number.isFinite(g.hs) || !Number.isFinite(g.as)) { out.push({ ...base, skip: "no_score" }); continue; }
      const tip = Date.parse(g.date);
      if (!dry && !Number.isNaN(tip) && now - tip > 12 * 3600000) { out.push({ ...base, skip: "stale" }); continue; }
      if (!NBA_AR[g.home] || !NBA_AR[g.away]) { out.push({ ...base, skip: "bad_name" }); continue; }
      const seriesLine = await nbaSeriesLine(env, g, phase, true);
      const caption = nbaGameCaption(g, phase, seriesLine);
      if (!caption) { out.push({ ...base, skip: "bad_caption" }); continue; }
      if (dry) { out.push({ ...base, dry: true, caption, series: seriesLine || "" }); continue; }
      let claimed = false;
      try { claimed = await claimOnce(env, "nba:ft:" + g.id, 5 * 86400, "1"); } catch { claimed = false; }
      if (!claimed) { out.push({ ...base, skip: "dup" }); continue; }
      if (!(await dayCap(env, false))) { await unclaim(env, "nba:ft:" + g.id).catch(() => {}); out.push({ ...base, skip: "cap" }); continue; }
      if (g.topDropped) { try { await guardLog(env, "nba_scorer_team_mismatch", `${g.home} vs ${g.away}: dropped scorer ${g.topDropped.map((x) => `${x.name} ${x.pts}`).join(", ")} (athlete team != game team)`, [d]); } catch {} } // 2026-11-26: post-time only
      const r = await nbaPost(env, caption, "match", { lg: NBA_PHASE_AR[phase] || "NBA", home: g.home, away: g.away, hs: g.hs, as: g.as }, g.id, false);
      if (!r.posted) { await capUndo(env); await unclaim(env, "nba:ft:" + g.id).catch(() => {}); out.push({ ...base, skip: r.via || "publish_fail", caption }); continue; }
      if (!g.series) { try { await nbaSeriesRecord(env, g); } catch {} } // KV-counted fallback only when ESPN gave no series
      out.push({ ...base, posted: true, via: r.via, caption, image: r.image, series: seriesLine || "" });
    }
  }
  return out;
}

// ===== Must-cover safety net (lineup -> coverage linkage, part 2) =====
// Runs on the per-minute path after kickoffTick. For every must-cover match
// ===== Manual FT results (2026-11-19 v98 — Amputee World Cup Mexico 2026, Momo 23:46 CET) =====
// FotMob/ESPN do NOT cover this tournament (verified live 19 Nov: FotMob
// matches 2026-11-19/20 has no amputee league; the WAFF site is a static
// archive with no Mexico 2026 results page; Flashscore has news only, no live
// scores). So the FT result cannot come from a feed — Jenny writes it (after
// verifying the live score) to KV "manual:ft" via POST /manual (QUOTA_KEY
// auth), and the minute tick publishes it once through the normal must-cover
// FT path (mcPublish -> koPublish legs). Exactly-once via the manual:ft:<key>
// claim (mcPublish sets it; the tick's fast-path check mirrors mustCoverTick).
// Coverage rules (Momo 23:46 CET): QF = FT result ONLY; SF + Final = kickoff +
// goals + FT; 3rd-place = kickoff + goals + FT (Momo 09:28 CET 22 Nov, Final
// rehearsal). The tick enforces the round's allowed kinds; a QF ko/goal
// entry is reported as skipped, never silently dropped. A Final ko/goal entry
// is built exactly like mustCoverTick builds it (same raw format, same
// toArabic text builder, same mcPublish leg chain, same exactly-once claim,
// same DAILY_CAP accounting) — see manualFtTick below.
const AMPUTEE_WC = { comp: "Amputee World Cup", rounds: { QF: ["ft"], SF: ["ko", "goal", "ft"], F: ["ko", "goal", "ft"], "3P": ["ko", "goal", "ft"] } }; // 3P added 2026-11-22 (Momo 09:28 CET: full 3rd-place coverage, like the Final, as the Final rehearsal)
// Round names as Jenny writes them via POST /manual: "QF" / "Quarter-final",
// "SF" / "Semi-final", "F" / "Final" — all map to the AMPUTEE_WC key.
// Unknown round -> falls back to ["ft"] (FT only), like the old code.
const manualRound = (r) => { const s0 = String(r || "QF").trim().toUpperCase(); if (s0 === "3P" || s0 === "3RD PLACE" || s0 === "THIRD PLACE") return "3P"; const s = s0.replace(/[^A-Z]/g, ""); if (s === "FINAL" || s === "F") return "F"; if (s === "SEMIFINAL" || s === "SF") return "SF"; if (s === "QUARTERFINAL" || s === "QF") return "QF"; return s; };
async function manualFtTick(env, dry = false) {
  const out = [];
  const postedKeys = new Set(); // 2026-11-24 (sports audit, duplicate Amputee final FT): keys posted this tick, pruned from the list below
  let list = [];
  try { list = await env.STATE.get("manual:ft", "json") || []; } catch { return out; }
  if (!Array.isArray(list) || !list.length) return out;
  for (const e of list) {
    try {
      if (!e || typeof e !== "object") continue;
      const kind = e.kind || "ft";
      const rn = manualRound(e.round);
      if (!(AMPUTEE_WC.rounds[rn] || ["ft"]).includes(kind)) { // QF allows ft only
        out.push({ key: e.key, kind, skip: "round allows ft only" });
        continue;
      }
      const key = `manual:ft:${e.key || [e.home, e.away, e.date].join("|")}`;
      const lgEn = e.comp || AMPUTEE_WC.comp;
      let raw = null;
      if (kind === "ft") {
        if (e.status !== "FT" || !e.home || !e.away || e.hs == null || e.as == null) continue; // not final yet: leave for a later tick
        raw = `🏁 FULLTIME. ${e.home} ${e.hs}–${e.as} ${e.away}. ${lgEn}`;
      } else if (kind === "ko") { // Final only: the entry itself is the trigger (written at kickoff); no status gate
        if (!e.home || !e.away) { out.push({ key: e.key, kind, skip: "incomplete" }); continue; }
        raw = `⚽ KICKOFF. ${e.home} 0–0 ${e.away}. ${lgEn}`;
      } else if (kind === "goal") { // Final only: same raw as mustCoverTick goals (player/min/team/pen/og)
        const player = e.player || e.scorer, min = e.min ?? e.minute, credited = e.team || e.credited;
        // 2026-11-23 (Momo order: Amputee WC no-scorer exception) — the WAFF
        // broadcast rarely shows a scorer graphic, so a verified score+minute
        // posts WITHOUT a name for Amputee WC rounds 3P/F only. Every other
        // comp keeps the scorer requirement (scorer-less => "incomplete").
        const noScorerOK = !player && lgEn === AMPUTEE_WC.comp && (rn === "3P" || rn === "F");
        if ((!player && !noScorerOK) || min == null || String(min) === "" || !credited || !e.home || !e.away || e.hs == null || e.as == null) { out.push({ key: e.key, kind, skip: "incomplete" }); continue; }
        const minS = String(min).replace(/\s+/g, "");
        if (!player) { // scorer-less Amputee WC goal (noScorerOK guaranteed above)
          if (e.og) raw = `GOAL! ${minS}' — Own goal, for ${credited}. ${e.home} ${e.hs}–${e.as} ${e.away}. ${lgEn}`;
          else raw = `GOAL! ${minS}' — ${credited} scores. ${e.home} ${e.hs}–${e.as} ${e.away}. ${lgEn}${e.pen ? " (pen)" : ""}`;
        } else if (e.og) raw = `${player} ${minS}' — Own goal, for ${credited}. ${e.home} ${e.hs}–${e.as} ${e.away}. ${lgEn}`;
        else raw = `GOAL! ${minS}' — ${player} scores for ${credited}. ${e.home} ${e.hs}–${e.as} ${e.away}. ${lgEn}${e.pen ? " (pen)" : ""}`;
      } // kind is always ko/goal/ft here: the round gate above rejects anything else
      if (await env.STATE.get(key)) { out.push({ key: e.key, kind, skip: "already posted" }); continue; }
      // STEP 2: a manual round-"F" entry IS the final declaration — a 0-big
      // new-league cup final posted via /manual must pass too. Before this,
      // the both-big gates blocked it, so the backstop only worked for
      // both-big finals (the case that never needed the final rule).
      // Amputee WC is unaffected (isNewLeagueCup false for its comp).
      if (isAlgDomestic(lgEn, "manual") && !algImportantMatch(e.home, e.away, lgEn, "manual")) { out.push({ key: e.key, kind, skip: "algeria_tierb" }); continue; } // Tier B (manual path): same gate as toArabic, on the structured league string
      const opts = (rn === "F" && isNewLeagueCup(lgEn, "manual")) ? { isFinal: true } : {};
      if (kind === "ft" && e.p1 != null && e.p2 != null) opts.pens = { p1: +e.p1, p2: +e.p2 }; // 2026-11-21 (Amputee SF2): shootout result — p1 = home pens, p2 = away pens (cxFinalPost convention); never into the raw string (parseScore would swallow it into the league field)
      // STEP 7 (radical fix, design §8 step 7): a manual FT/KO/goal is checked against fixture truth before mcPublish. A blocklisted fixture is refused (truth_blocked — a human must clear the block explicitly, never silently). A drop state (postponed/cancelled/suspended/abandoned) is refused (truth_<state>). A live/not-started fixture is HELD for an FT (not finished yet — retry next tick) but proceeds for a KO/goal; a finished fixture proceeds for FT/goal but refuses a stale KO. An absent/unknown fixture proceeds — the human is the verifier when FotMob cannot adjudicate (e.g. Amputee WC, which FotMob does not cover). The POST /manual handler is intentionally NOT gated (entries are written ahead of the match; this pre-publish check is the guard).
      {
        let tM = null;
        try { if (await isBlocked(env, { home: e.home, away: e.away, day: (e.date || "").slice(0, 10).replace(/-/g, "") || ymd(new Date()) })) { out.push({ key: e.key, kind, skip: "truth_blocked" }); try { await guardLog(env, "truth_blocked", `${e.home} vs ${e.away} — ${lgEn} :: manual ${kind} refused, fixture blocklisted`, ["manual"]); } catch {} continue; } } catch {}
        try { tM = await fixtureTruth(env, { home: e.home, away: e.away, league: lgEn, actor: "manual", lgKey: "" }); } catch { tM = null; } // lgKey "" = team-only lookup: the manual league string is ambiguous ("Ligue 1" is BOTH the French and the Algerian league — feedLeagueKey resolves it to fra.1), so the teams are the identity, not the label.
        if (tM && TRUTH_DROP_STATES.includes(tM.state)) { out.push({ key: e.key, kind, skip: "truth_" + tM.state }); try { await guardLog(env, "truth_" + tM.state, `${e.home} vs ${e.away} — ${lgEn} :: manual ${kind} refused, fixture ${tM.state}`, ["manual", "fm" + (tM.fmId || "?")]); } catch {} continue; }
        if (tM && tM.state === "live" && kind === "ft") { out.push({ key: e.key, kind, skip: "truth_not_finished_yet" }); continue; }
        if (tM && tM.state === "not-started") { out.push({ key: e.key, kind, skip: "truth_not_started" }); continue; }
        if (tM && tM.state === "finished" && kind === "ko") { out.push({ key: e.key, kind, skip: "truth_finished" }); continue; }
      }
      const ar = toArabic(raw, "manual", opts);
      const mcard = CARD; // 2026-11-24 (sports audit, JSK–MCA FT card): capture the card with the caption — mcPublish awaits resolve() before reading the module-level CARD, so a concurrent invocation's toArabic could swap it underneath.
      if (!ar) { out.push({ key: e.key, kind, skip: "gated" }); continue; }
      const ev = { id: "manual:" + (e.key || ""), home: e.home, away: e.away, lgName: lgEn };
      const top = isTopMatch(e.home, e.away);
      const posted = await mcPublish(env, ar, kind, top, ev, key, dry, mcard);
      out.push({ key: e.key, home: e.home, away: e.away, kind, posted: !!posted, ...(posted ? {} : { skip: "publish" }) });
      if (posted) postedKeys.add(key);
    } catch {}
  }
  // 2026-11-24 (sports audit, duplicate Amputee final FT): prune POSTED entries from the list — the list lives 5 days but the posted marker lived only 24h, so the first tick after the marker expired re-posted the FT (03:08:47Z, 24h01m after the original). Pruning is the primary guard (the 5-day marker in mcPublish is the second). Only rewrite when the stored list is unchanged since we read it (a concurrent POST /manual wins — its entries are never dropped). Dry runs never prune (read-only).
  if (postedKeys.size && !dry) {
    try {
      const cur = await env.STATE.get("manual:ft", "json") || [];
      const same = Array.isArray(cur) && cur.length === list.length && cur.every((x, i) => JSON.stringify(x) === JSON.stringify(list[i]));
      if (same) {
        const kept = list.filter((x) => !postedKeys.has(`manual:ft:${x.key || [x.home, x.away, x.date].join("|")}`));
        if (kept.length !== list.length) await env.STATE.put("manual:ft", JSON.stringify(kept), { expirationTtl: 86400 * 5 });
      }
    } catch {}
  }
  return out;
}

// (lineup posted), it polls FotMob matchDetails directly and posts any goal or
// FT the feed missed. Fail-closed: any fetch/parse/publish failure skips that
// match (never throws, never blocks the tick). Exactly-once per post via the
// ===== Stable FotMob goal identity + frozen score (2026-11-20, duplicate Ronaldo goal) =====
// FotMob's events.events is NEWEST-FIRST, so the array index of a goal MOVES as later goals arrive — the old key mcgoal:<fmId>:<i> gave Ronaldo a fresh key when Galeno's 45+1' goal arrived, and the score was COUNTED up to index i in the newest-first array (1-1 instead of the true 0-1). The stable identity of a goal is its minute + the credited team; the score at the goal minute is the event's PRE-goal homeScore/awayScore + 1 on the credited side (FotMob carries no newScore field; verified live 2026-11-20 on match 5989885: 32' Belkhadem pre [0,0] -> post [0,1]).
function mcGoalKey(fmId, g, home, away, idx) { // position-independent: same goal at any array position -> same key (minute + credited team + scorer, so two goals in the same minute by the same team still differ)
  // 2026-11-21 (One Gate leftovers, code-trace class 11): the scorer key was the RAW FotMob name, so "C. Ronaldo" vs "Cristiano Ronaldo"
  // (and "Abdueli" vs "Abduweli Behram") keyed DIFFERENTLY and the goal re-posted; unnamed scorers collapsed to pk="?" so two same-minute
  // same-team goals shared one key and the second was dropped. The key is now surname + first initial only (playerKey canonicalises the
  // name first), and an unnamed scorer is disambiguated by the pre-goal score (two goals in one minute have different pre-goal scores),
  // else by the chronological index. Same team + minute + surname + initial colliding for two DIFFERENT players is accepted (rare;
  // brothers share a surname but not an initial; the FT post still carries all scorers).
  const min = String(g.timeStr ?? g.time ?? "?").replace(/['\s]/g, "");
  const credited = g.isHome ? home : away;
  let tk = ""; try { tk = teamKey(credited).k; } catch { tk = String(credited || "?").toLowerCase().replace(/[^a-z0-9]+/g, ""); }
  const rawName = (g.player && g.player.name) || "";
  let pk;
  if (!rawName || isBadScorer(rawName)) {
    const hs = Number(g.homeScore), as = Number(g.awayScore);
    pk = (!Number.isNaN(hs) && !Number.isNaN(as)) ? `u${hs}-${as}` : (idx != null ? `u${idx}` : "?");
  } else {
    const toks = playerKey(rawName).split(" ").filter(Boolean);
    const sur = toks[toks.length - 1] || "", ini = toks[0] ? toks[0][0] : "";
    pk = ((ini + sur).replace(/[^a-z0-9]/g, "")) || "?";
  }
  return `mcgoal:${fmId}:${min}:${tk || "?"}:${pk}`;
}
function isRedCard(x) { // 2026-11-24 (Waad 45+2'): FotMob Card discriminator, confirmed against the live matchDetails payload for match 6050103 (type:"Card", card:"Red"). A second yellow has NO discriminator in the payload (no secondYellow flag, cardDescription/reason null) — isSecondYellow below returns false (unknown), so a second-yellow red posts only via the feed path, never via mustCover.
  return !!(x && x.type === "Card" && x.card === "Red");
}
function isSecondYellow(r) { // 2026-11-24: FotMob carries no second-yellow discriminator — always false (unknown). Kept as a function so a future payload field can flip it without touching the call sites.
  return false;
}
function mcRedKey(fmId, r, home, away, idx) { // mirror of mcGoalKey: minute + credited team + player (initial+surname); unnamed -> pre-red score, else index
  const min = String(r.timeStr ?? r.time ?? "?").replace(/['\s]/g, "");
  const credited = r.isHome ? home : away;
  let tk = ""; try { tk = teamKey(credited).k; } catch { tk = String(credited || "?").toLowerCase().replace(/[^a-z0-9]+/g, ""); }
  const rawName = (r.player && r.player.name) || "";
  let pk;
  if (!rawName || isBadScorer(rawName)) {
    const hs = Number(r.homeScore), as = Number(r.awayScore);
    pk = (!Number.isNaN(hs) && !Number.isNaN(as)) ? `u${hs}-${as}` : (idx != null ? `u${idx}` : "?");
  } else {
    const toks = playerKey(rawName).split(" ").filter(Boolean);
    const sur = toks[toks.length - 1] || "", ini = toks[0] ? toks[0][0] : "";
    pk = ((ini + sur).replace(/[^a-z0-9]/g, "")) || "?";
  }
  return `mcred:${fmId}:${min}:${tk || "?"}:${pk}`;
}
function mcGoalKeyParts(key) { // "mcgoal:<fmId>:<min>:<teamKey>:<pk>" -> {fmId, min, teamK, pk} or null (mcft:/mcred:/manual: keys are not goal markers and never enter the index)
  if (!key || typeof key !== "string" || !key.startsWith("mcgoal:")) return null;
  const parts = key.split(":");
  if (parts.length < 5) return null;
  return { fmId: parts[1], min: parts[2], teamK: parts[3], pk: parts.slice(4).join(":") };
}
async function mcGoalIdxAppend(env, key, ttl) { // 2026-11-26 (KV LIST FIX): append one POSTED goal to the per-match index mcgoalidx:<fmId> (JSON array of [min, teamKey, pk] triples) — the replacement for rawMark's raw-KV mcgoal: marker (rawMark retired: its only consumers were the two raw.list() calls below, both gone). The index is read with ONE get by postedGoalMinutes/mcRetractCheck; the raw.list() enumeration that burned 651 KV lists on 25 Nov (65% of the 1,000/day free cap) is gone. Atomic via the DO (kc_idxappend, wrapped env) — no worker-side read-modify-write, so two goals in one tick cannot lose one; exact-triple dedupe. The DO copy of the marker (putBatched) stays the truth (exactly-once is DO-guarded by kc_claim) and is untouched. Best-effort, never throws. Only mcgoal: keys — other claimKeys (mcft:/mcred:/ev:) have no index consumer, exactly like rawMark before it. Deliberately NOT called for the AF-drop marker (mustCover): that goal was never posted, so it must never appear in a retraction/minute index. D1 PRIMARY 2026-11-26: the D1 posted_goals row is written FIRST (one atomic batch with the claims marker row); the DO/KV path below still runs as the dual-write copy and the automatic emergency store (Momo 2026-11-26: if D1 stops or runs out, KV takes over automatically). A D1 failure logs d1_fallback + queues the marker for the reconciler; if the DO/KV write ALSO fails, a d1_marker_fail line is logged and the claim is NOT released (a missing marker alone can never duplicate a post).
  try {
    const p = mcGoalKeyParts(key);
    if (!p) return false;
    const k = `mcgoalidx:${p.fmId}`;
    const rec = { m: p.min, t: p.teamK, p: p.pk };
    let d1ok = false;
    if (d1On(env)) { try { d1ok = await d1MarkGoal(env, key, ttl || 86400); } catch (e) { await d1NoteFallback(env, "goal", key, ttl || 86400, "1", true); } }
    let doOk = false;
    if (env.STATE && typeof env.STATE.idxAppend === "function") doOk = !!(await env.STATE.idxAppend(k, rec, ttl || 86400));
    else if (env.QUOTA) { const r = await quotaDO(env, { op: "kc_idxappend", k, rec, ttl: ttl || 86400 }); doOk = !!(r && r.ok); }
    else {
      const raw = (env.STATE && env.STATE.raw) || env.STATE; // raw env (no wrapper, no DO): best-effort raw-KV read-modify-write of the same key/shape
      if (!raw || typeof raw.get !== "function" || typeof raw.put !== "function") return d1ok;
      let arr = [];
      try { const p2 = JSON.parse((await raw.get(k)) || "[]"); if (Array.isArray(p2)) arr = p2; } catch {}
      const kk = rec.m + "|" + rec.t + "|" + rec.p;
      if (!arr.some((r) => Array.isArray(r) && r.length >= 3 && (r[0] + "|" + r[1] + "|" + r[2]) === kk)) arr.push([rec.m, rec.t, rec.p]);
      await raw.put(k, JSON.stringify(arr), { expirationTtl: ttl || 86400 });
      doOk = true;
    }
    if (!d1ok && !doOk) { try { await guardLog(env, "d1_marker_fail", key, ["d1", "do-kv"]); } catch {} }
    return d1ok || doOk;
  } catch { return false; }
}

async function feedGoalMark(env, mid, sc, gt) { // 2026-11-24 (feed retraction): write the match-keyed posted record for a FEED-posted goal, in mcgoal: format (mcGoalKey), so mcRetractCheck can retract it exactly like a mustCover-posted goal. Returns the key or "". Never throws. TTL 24h, like mcPublish's marker. Call ONLY on confirmed hand-off (Buffer true / AP / Make accepted) — never before the publish legs, or a failed post would be marked posted.
  try {
    if (!mid || !sc || !gt || !gt.min || !gt.team) return "";
    const key = mcGoalKey(mid, { timeStr: String(gt.min), time: goalMin(gt.min), isHome: teamKey(gt.team).k === teamKey(sc.home).k, player: { name: gt.p || "" } }, sc.home, sc.away, null);
    if (env.STATE.putBatched) await env.STATE.putBatched(key, "1", { expirationTtl: 86400 });
    else await env.STATE.put(key, "1", { expirationTtl: 86400 });
    await mcGoalIdxAppend(env, key, 86400); // posted-goals index (see mcGoalIdxAppend): the DO copy alone is invisible to the index readers
    await guardLog(env, "feed_goal_marked", key, ["feed", "fm=" + mid]);
    return key;
  } catch { return ""; }
}
function postedGoalKey(team, name) { // the "teamKey:pk" tail of an mcgoal: marker, where pk is initial+surname (mcGoalKey: ini = first token's initial, sur = last token). Same canonicalisation on both sides, so a lookup matches only the exact same player — a surname-only rendering ("Esposito" -> "eesposito") does NOT match the full-name marker ("fesposito") and fails open to feed minutes. Deliberately exact: a wrong-minute override is worse than no override.
  const toks = playerKey(name || "").split(" ").filter(Boolean);
  const sur = toks[toks.length - 1] || "", ini = toks[0] ? toks[0][0] : "";
  return teamKey(team).k + ":" + (((ini + sur).replace(/[^a-z0-9]/g, "")) || "?");
}
async function postedGoalMinutes(env, fmId) { // 2026-11-23 (sports audit, item 1 — HT minute reuse, RADICAL): the minutes the bot ITSELF already posted for this match, read back from its own per-match index mcgoalidx:<fmId> (one GET; 24h TTL, appended by mcPublish/feedGoalMark after a verified post). Map "teamKey:pk" -> [raw minute strings]. A brace needs the whole index, not one value: two entries for one player (16' + 32') must not collapse to a single minute. HT/FT composers consult this BEFORE the feed (FotMob), so a corrected re-post (Esposito 32') always wins over a stale feed minute (33'): an HT/FT post can never show a minute the page itself did not post. Fail-open: any STATE/get failure (or a missing/corrupt index) returns an empty map and the composers fall back to feed minutes unchanged. KV LIST FIX 2026-11-26: the raw.list() enumeration is gone (651 lists on 25 Nov = 65% of the 1,000/day free cap) — the read is a single governor-counted get (DO mget in the wrapped path, KV get when the DO is down). D1 PRIMARY 2026-11-26: triples now come from d1PostedTriplesAll — D1 posted_goals rows UNION the DO/KV index, so a marker written to KV during a D1 outage is still seen (or the goal re-posts).
  const map = new Map();
  try {
    for (const r of await d1PostedTriplesAll(env, fmId)) {
      if (!Array.isArray(r) || r.length < 3) continue; // index entries are [min, teamKey, pk] triples
      const key = r[1] + ":" + r[2];
      if (!map.has(key)) map.set(key, []);
      if (!map.get(key).includes(r[0])) map.get(key).push(r[0]);
    }
  } catch {}
  return map;
}

function applyPostedMinutes(goals, posted) { // override each goal's display minute with the POSTED minute of the SAME goal: the posted minute nearest the feed minute, within ±2' (the same goal re-reported at most 2' off — live-vs-official deltas observed 22 Nov: Cissé 62' vs 60'). One-to-one: each posted minute is consumed by at most one feed goal (closest match wins; ties by order). Before this fix the loop was greedy — the 50' Fernandes goal was overwritten to 48' because 48' was the only posted minute and the nearest within ±2' (2026-11-26 sports audit: the 50' goal post never existed, so the FT list read "48'، 48'"). A brace is safe: each feed minute matches its own nearest posted minute. No posted minute within ±2' -> feed minute kept (fail open). The raw posted string is kept, so stoppage time still renders "90+1'", never "91'".
  if (!posted || !posted.size) return goals;
  const cands = [];
  for (let i = 0; i < goals.length; i++) {
    const g = goals[i];
    try {
      const k = postedGoalKey(g.team, g.p);
      if (k.endsWith(":?")) continue; // unnamed scorer: no reliable key
      const mins = posted.get(k);
      if (!mins || !mins.length) continue;
      const feed = goalMin(g.min);
      let best = null, bestD = 3;
      for (const m of mins) { const d = Math.abs(goalMin(m) - feed); if (d < bestD) { bestD = d; best = m; } }
      if (best != null) cands.push({ i, key: k + "|" + best, best, d: bestD });
    } catch {}
  }
  cands.sort((a, b) => a.d - b.d || a.i - b.i); // closest match first, so the true owner of a posted minute takes it
  const used = new Set();
  for (const c of cands) { if (used.has(c.key)) continue; used.add(c.key); goals[c.i].min = c.best; }
  return goals;
}
function mcGoalScore(g, evsAsc, idx) { // [home, away] AT the goal minute, from the event's pre-goal scores + 1 on the credited side; falls back to counting goals in the CHRONOLOGICAL array up to idx when pre-goal scores are absent
  const hs = Number(g.homeScore), as = Number(g.awayScore);
  if (!Number.isNaN(hs) && !Number.isNaN(as)) return g.isHome ? [hs + 1, as] : [hs, as + 1];
  let h = 0, a = 0;
  for (let j = 0; j <= idx && j < evsAsc.length; j++) { const e = evsAsc[j]; if (e && e.isGoal) { if (e.isHome) h++; else a++; } }
  return [h, a];
}

// mcgoal:/mcft: keys (STATE.get fast path + claimOnce atomic guard).
async function mustCoverTick(env, dry = false) {
  const out = [];
  let afVerifiedMc = 0; // API-Football verifications this tick (cap 8 — see the AF hook in the goals loop below)
  const days = [ymd(new Date(Date.now() - 86400000)), ymd(new Date())];
  if (env.STATE.prefetch) await env.STATE.prefetch(days.map((d) => `mcday:${d}`)); // DO-quota batching (2026-11-19): the day lists in 1 call (was 1 per day)
  for (const day of days) {
    let recs = [];
    try { recs = await mcDay(env, day); } catch { continue; }
    try { // v90: + FotMob live matches in covered leagues (synthetic records) — mustCoverTick no longer depends on a lineup having been built. Dedupe by fmId against the mcDay records.
      const live = await fmLiveRecs(env, [day]);
      const have = new Set(recs.map((r) => String((r && r.fmId) || "")));
      for (const r of live) if (r.fmId && !have.has(String(r.fmId))) recs.push(r);
    } catch {}
    try { // 2026-11-21 (Egypt wiring): + finished matches in FotMob-only leagues with no feed actor (Egypt) — their FTs have no other source (no actor, no lineups). Dedupe by fmId against mcDay + live records.
      const fin = await fmFinishedRecs(env, [day]);
      const haveF = new Set(recs.map((r) => String((r && r.fmId) || "")));
      for (const r of fin) if (r.fmId && !haveF.has(String(r.fmId))) recs.push(r);
    } catch {}
    if (env.STATE.prefetch) await env.STATE.prefetch(recs.filter((r) => r && r.fmId).map((r) => `mcft:${r.fmId}`)); // DO-quota batching (2026-11-19): the FT markers in 1 call (was 1 per must-cover match)
    for (const rec of recs) {
      if (!rec || !rec.fmId) continue; // FotMob id is the key to matchDetails
      let det = null;
      try { det = await fmDetails(env, rec.fmId); } catch { continue; }
      if (!det) continue;
      const st = det.header?.status || {};
      const teams = det.header?.teams || [];
      if (teams.length !== 2 || !teams[0].name || !teams[1].name) continue;
      const home = teams[0].name, away = teams[1].name;
      const hs = String(teams[0].score ?? 0), as = String(teams[1].score ?? 0);
      const lgEn = LG_EN[rec.lg] || rec.lg || "";
      // STEP 6 (radical fix, design §8 step 6): one state machine — the FT/HT/live reads below go through fixtureTruthDecide (the same decide function the feed path uses), not three ad-hoc status reads. A drop state (postponed/cancelled/suspended/abandoned) is a proven phantom: blocklist + skip on every path. No trust decrement here — mustCover is a system recovery path, not a feed actor.
      const truth = fixtureTruthDecide(det, { home, away, league: lgEn }, Date.now());
      if (TRUTH_DROP_STATES.includes(truth.state)) {
        if (!dry) { try { await truthBlockWrite(env, { fmId: rec.fmId, home, away, day, reason: truth.state, actor: "mustcover" }); } catch {} }
        try { await guardLog(env, "truth_" + truth.state, `${home} vs ${away} — ${lgEn} :: mustCover record refused, fixture ${truth.state}`, ["mustcover", "fm" + rec.fmId]); } catch {}
        out.push({ fmId: rec.fmId, home, away, lg: lgEn, kind: "gate", skip: "truth_" + truth.state });
        continue;
      }
      const isFinal = isNewLeagueCup(lgEn, "mustcover") && cupFinalRound(det) === "final"; // 2026-11-21 (Egypt wiring, v137 on the FotMob path): the feed path sets isFinal via isCupFinal; must-cover never did, so a 0-big new-league cup final via FotMob was blocked by the both-big gate. det is already fetched — cupFinalRound reads it, no extra call. League matches short-circuit on isNewLeagueCup.
      const isPlayoff = isArgDomestic(lgEn, "mustcover") === "l1" && isArgPlayoffRound(cupFinalRound(det)); // 2026-11-26 (Momo: Boca–Rivadavia): Argentina league playoff (knockout) — one big team passes (round from FotMob matchDetails, same source as cupFinalRound)
      if (rec.lg === "alg" && !(isAlgBig7(home) && isAlgBig7(away))) { out.push({ fmId: rec.fmId, home, away, lg: lgEn, kind: "gate", skip: "algeria" }); continue; } // Tier B on the structured key — immune to league-name strings (covers goals + FT). 2026-11-24 (radical fix): was a silent `continue` — the drop left no trace anywhere.
      if (isEgyDomestic(lgEn, "mustcover") && !egyImportantMatch(home, away, lgEn, "mustcover", { isFinal })) { out.push({ fmId: rec.fmId, home, away, lg: lgEn, kind: "gate", skip: "egypt" }); continue; } // Egypt both-big (Momo 2026-11-21) on the structured key — mirrors the toArabic gate; a cup final passes via isFinal. 2026-11-24 (radical fix): was a silent `continue`.
      const ev = { id: "fm" + rec.fmId, home, away, lgName: lgEn };
      const top = isTopMatch(home, away);
      // --- FT (finished): one post, scorers from FotMob (names, not just minutes) ---
      // The finished-records sweep (fmFinishedRecs) is the DESIGNATED FT publisher (§5.8): every finished match in a covered league gets its FT from FotMob, whether or not the feed ever mentioned it. The feed FT is a fast path for the same post (dedupe decides which wins), not the only path.
      if (truth.state === "finished") {
        // 2026-11-20 RADICAL: FT freshness guard — a must-cover FT posts only
        // within 5h of kickoff (a cap-blocked FT must not go out hours late).
        const koTs = Date.parse(det?.general?.matchTimeUTCDate || ""); if (koTs && Date.now() - koTs > 5 * 3600 * 1000) { out.push({ fmId: rec.fmId, home, away, kind: "ft", skip: "stale-ft" }); continue; }
        try {
          const key = `mcft:${rec.fmId}`;
          const alreadyFt = !!(await env.STATE.get(key));
          // 2026-11-26 (sports audit, Pavlovic OG 65' never posted): the missed-goal + missed-red sweeps
          // used to run ONLY inside the first FT tick (mcft: unset). A goal FotMob lists AFTER the FT post
          // had no route: the live goal loop blocks it (goal-after-ft) and the FT branch never re-entered
          // once mcft: was set. The sweeps now run for EVERY finished match in the freshness window — the
          // FT post itself stays inside if (!alreadyFt) below. A re-sweep of an already-posted FT is bounded
          // to KO+4h (FT + ~1h of late landings); the first FT tick is bounded by the 5h freshness guard
          // above, as before. The live loop's goal-after-ft block stays (it guards the live path; the sweep
          // is the designated post-FT route — same design as the Nusa 90+4' fix).
          if (!alreadyFt || !koTs || Date.now() - koTs < 4 * 3600 * 1000) {
            // 2026-11-22 (FT-miss radical): MISSED-GOAL SWEEP — runs for EVERY finished match in the freshness window, not only the first FT tick (2026-11-26 sports audit, Pavlovic OG 65'): a goal FotMob lists AFTER the FT post had no route (live loop blocks it, FT branch never re-entered). The mcgoal marker + mcPublish claims are the dedupe, so re-running is safe. — a goal both paths missed (feed verify-drop, must-cover 12-cap, FotMob lag vs the 15-min recency guard) is re-posted here at FT time, before the FT card. The mcgoal marker + mcPublish's evK2/minute claims are the dedupe: a goal either path already posted is skipped (claims fail), so this can only ADD a missing goal, never duplicate one. Capped at 3 per match; the 15-min recency guard deliberately does NOT apply (sweep goals are late by definition); the FT 5h freshness guard above bounds it. A goal whose feed evK was ORPHANED (Bellingham 66') is still blocked by that claim until it expires — the orphan class is fixed at the source by the per-item try/catch above, not by this sweep.
            try {
              const sev = (det.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal").sort((a, b) => fmEventTime(a) - fmEventTime(b));
              let swept = 0;
              for (let si = 0; si < sev.length && swept < 3; si++) {
                const sg = sev[si];
                const skey = mcGoalKey(rec.fmId, sg, home, away, si);
                if (await env.STATE.get(skey)) continue; // already posted/handled by the goal loop
                const smin = fmMinStr(sg);
                const splayer = (sg.player && sg.player.name) || "";
                if (!splayer) continue;
                const scredited = sg.isHome ? home : away;
                const sog = sg.ownGoal === true || sg.suffix === "OG";
                const spen = sg.goalDescription === "Penalty" || sg.suffix === "Pen";
                const [sh, sa] = mcGoalScore(sg, sev, si);
                const sraw = sog ? `${splayer} ${smin}' \u2014 Own goal, for ${scredited}. ${home} ${sh}\u2013${sa} ${away}. ${lgEn}` : `GOAL! ${smin}' \u2014 ${splayer} scores for ${scredited}. ${home} ${sh}\u2013${sa} ${away}. ${lgEn}${spen ? " (pen)" : ""}`;
                const sar = toArabic(sraw, "mustcover", { isFinal, isPlayoff });
                const scard = CARD; // 2026-11-24 (sports audit, JSK–MCA FT card): the sweep's toArabic REPLACES the module-level CARD — a sweep goal whose mcPublish then refuses to duplicate (minute claim held by the feed post) left a goal card behind for the FT post to render. Capture it per goal and pass it explicitly.
                if (!sar) continue;
                const sposted = await mcPublish(env, sar, "goal", top, ev, skey, dry, scard);
                if (sposted) { swept++; out.push({ fmId: rec.fmId, home, away, kind: "goal", idx: si, min: smin, player: splayer, posted: true, sweep: true }); }
              }
            } catch {}
            // 2026-11-24 (Waad 45+2'): MISSED-RED SWEEP — same every-tick rule as the goal sweep above (2026-11-26 sports audit). — mirror of the missed-goal sweep above: a red card both paths missed is re-posted here at FT time, before the FT card. Same dedupe (mcred: marker + mcPublish's evK2/minute claims). Capped at 2 per match.
            try {
              const sevR = (det.content?.matchFacts?.events?.events || []).filter((x) => x && isRedCard(x)).sort((a, b) => fmEventTime(a) - fmEventTime(b));
              let sweptR = 0;
              for (let ri = 0; ri < sevR.length && sweptR < 2; ri++) {
                const sr = sevR[ri];
                const skeyR = mcRedKey(rec.fmId, sr, home, away, ri);
                if (await env.STATE.get(skeyR)) continue;
                const srmin = fmMinStr(sr);
                const srplayer = (sr.player && sr.player.name) || "";
                if (!srplayer) continue;
                const srcredited = sr.isHome ? home : away;
                const srraw = `🟥 Red Card ${srmin}' — ${srplayer} (${srcredited}). ${home} ${hs}–${as} ${away}. ${lgEn}`;
                const srar = toArabic(srraw, "mustcover", { isFinal, isPlayoff });
                const srcard = CARD;
                if (!srar) continue;
                const srposted = await mcPublish(env, srar, "red", top, ev, skeyR, dry, srcard);
                if (srposted) { sweptR++; out.push({ fmId: rec.fmId, home, away, kind: "red", idx: ri, min: srmin, player: srplayer, posted: true, sweep: true }); }
              }
            } catch {}
          }
          if (alreadyFt) continue; // FT already out; the sweeps above were the only work
          {
            // 2026-11-23 (sports audit): if the feed path already posted
            // this FT (canonical ev:ft:fm<id> claim held), the FT post itself is skipped
            // and mcft: is marked so the match stops being retried. (The missed-goal
            // sweep already ran above — it is no longer inside this block.)
            let feedFt = false;
            try { feedFt = !!(await env.STATE.get("ev:ft:fm" + rec.fmId)); } catch {}
            const raw = `\u{1F3C1} FULLTIME. ${home} ${hs}\u2013${as} ${away}. ${lgEn}`;
            let ar = toArabic(raw, "mustcover", { isFinal, isPlayoff });
            const fcard = CARD; // 2026-11-24 (sports audit, JSK–MCA FT card): capture with the caption — postedGoalMinutes and the 45 s retry below await, and the missed-goal sweep above already replaced the module-level CARD once, so capture the FT card now before any further await can swap it.
            if (ar) {
              const sc0 = { home, away, hs, as, league: lgEn };
              if (fcard) { fcard.hs = hs; fcard.as = as; } // 2026-11-24 (sports audit): the card score IS the caption score — re-assert from the FotMob score before any await can swap the card.
              const postedMins = await postedGoalMinutes(env, rec.fmId); // 2026-11-23 (item 1): FT minutes come from what was posted, not the feed
              let fb = fmScorersFrom(det, sc0, postedMins);
              if (!fb && !dry && !feedFt) { // 2026-11-16 (Momo: Germany-Netherlands FT posted twice — the must-cover copy had NO scorers because FotMob's Goal events had not all landed yet) — one retry after 45 s (re-fetch matchDetails), then the ESPN fallback, same as the feed path. 2026-11-23: skipped when the feed FT is already out (no FT post to build scorers for).
                try { await new Promise((res) => setTimeout(res, 45000)); const det2 = await fmDetails(env, rec.fmId, true); /* fresh=true: the 45s retry must re-fetch live, not return the cached stale det */ if (det2) fb = fmScorersFrom(det2, sc0, postedMins); } catch {}
                if (!fb) { try { fb = await espnScorersFallback(env, sc0, postedMins); } catch {} }
              }
              if (fb) {
                ar = ar.includes("\n\n\u{1F3C6}") ? ar.replace("\n\n\u{1F3C6}", fb.blk + "\n\n\u{1F3C6}") : ar.replace("\n\n#[[", fb.blk + "\n\n#[[");
                if (fcard) { fcard.hsc = fb.home.join("\n"); fcard.asc = fb.away.join("\n"); }
              }
              if (feedFt) {
                if (!dry) { try { await env.STATE.put(key, "1", { expirationTtl: 86400 }); } catch {} }
                out.push({ fmId: rec.fmId, home, away, kind: "ft", skip: "feed-ft" });
              } else {
                const posted = await mcPublish(env, ar, "ft", top, ev, `mcft:${rec.fmId}`, dry, fcard);
                out.push({ fmId: rec.fmId, home, away, kind: "ft", posted: !!posted, ...(posted ? {} : { skip: "publish" }) });
              }
            } else out.push({ fmId: rec.fmId, home, away, kind: "ft", skip: koGatePass({ home, away, lgName: lgEn, isPlayoff }, lgEn, isFinal) || "gated" }); // 2026-11-24 (radical fix): the specific gate reason, not the bare word "gated"
          }
        } catch (e) {
          // 2026-11-26 (sports audit, missing Brugge FT): the FT branch used to swallow every throw in an empty
          // catch {} — a DO/KV error, subrequest-budget error or card-build throw dropped exactly one FT among
          // simultaneous matches with NO guard log and NO out entry (a silent drop; logTickSkips only logs out
          // entries). Log it and surface it as an out entry so a future drop is diagnosable, not silent.
          try { await guardLog(env, "mc_ft_throw", `${home} vs ${away} — ft`, ["mustcover", "fm" + rec.fmId, String(e && e.message || e).slice(0, 80)]); } catch {}
          out.push({ fmId: rec.fmId, home, away, kind: "ft", skip: "ft-throw" });
        }
        continue; // finished: goals are covered by the FT post
      }
      // --- HT (halftime): one post, scorers from FotMob (names + minutes, first half) ---
      // 2026-11-21 (O-74 / item 5: dev-1 covered FT only — mustCoverTick had NO HT branch at all, so an HT post existed only when a feed
      // actor posted one; the feed path already carries scorers for HT, the FotMob path never did). Mirrors the FT branch above: same raw
      // shape ("⏸️ HALFTIME. ...", parsed by toArabic's HALFTIME branch), same fmScorersFrom + CARD.hsc/asc + caption block, same
      // mcPublish chain (claim key mcht:<fmId> + the feed path's shared ev: keys — 2026-11-21 duplicate Nice-PSG HT: the ev: cross-path
      // claim used to cover ft/goal only, and the minute-claim is a NO-OP for HT (evMinKey needs "في الدقيقة N" in line 0; HT captions
      // carry no minute), so a feed HT 3 min after a mustCover HT posted twice. mcPublish now claims the CANONICAL ev:ht:fm<fmId> for ht
      // too, plus the text key ev:sha16(evKey("ht", ar)) — the same score-lines key the feed path claims (its fallback when fmFindMatch
      // finds no match). No freshness guard needed: the branch fires only while liveTime.short is exactly "HT" — once the 2nd half
      // starts the short becomes "46'" and the branch stops. The toArabic importance gates (small-match / domestic both-big / ...) apply
      // to HT exactly as to FT, so a 0-big HT still posts nothing.
      if (truth.state === "live" && st.liveTime?.short === "HT") {
        try {
          const key = `mcht:${rec.fmId}`;
          if (!(await env.STATE.get(key))) {
            const raw = `⏸️ HALFTIME. ${home} ${hs}\u2013${as} ${away}. ${lgEn}`;
            let ar = toArabic(raw, "mustcover", { isFinal, isPlayoff });
            const hcard = CARD; // 2026-11-24 (sports audit, JSK–MCA FT card): capture with the caption — the 45 s retry below awaits before mcPublish reads the module-level CARD.
            if (ar) {
              const sc0 = { home, away, hs, as, league: lgEn };
              if (hcard) { hcard.hs = hs; hcard.as = as; } // 2026-11-24 (sports audit): the card score IS the caption score — re-assert from the FotMob score before any await can swap the card.
              const postedMins = await postedGoalMinutes(env, rec.fmId); // 2026-11-23 (item 1): HT minutes come from what was posted, not the feed
              let fb = fmScorersFrom(det, sc0, postedMins);
              if (!fb && !dry) { // same 45 s retry as the FT branch: a very late first-half goal may not have landed yet
                try { await new Promise((res) => setTimeout(res, 45000)); const det2 = await fmDetails(env, rec.fmId, true); /* fresh=true: the 45s retry must re-fetch live, not return the cached stale det */ if (det2) fb = fmScorersFrom(det2, sc0, postedMins); } catch {}
                if (!fb) { try { fb = await espnScorersFallback(env, sc0, postedMins); } catch {} }
              }
              if (fb) {
                ar = ar.includes("\n\n🏆") ? ar.replace("\n\n🏆", fb.blk + "\n\n🏆") : ar.replace("\n\n#[[", fb.blk + "\n\n#[[");
                if (hcard) { hcard.hsc = fb.home.join("\n"); hcard.asc = fb.away.join("\n"); }
              }
              const posted = await mcPublish(env, ar, "ht", top, ev, key, dry, hcard);
              out.push({ fmId: rec.fmId, home, away, kind: "ht", posted: !!posted, ...(posted ? {} : { skip: "publish" }) });
            } else out.push({ fmId: rec.fmId, home, away, kind: "ht", skip: koGatePass({ home, away, lgName: lgEn, isPlayoff }, lgEn, isFinal) || "gated" }); // 2026-11-24 (radical fix): the specific gate reason, not the bare word "gated"
          }
        } catch {}
      }
      if (truth.state !== "live" || !st.ongoing) continue; // not live yet (not-started/postponed/absent) — the truth state is the gate, ongoing is the live-clock guard
      // v90b: recency guard — mustCover is a FAST backup (FotMob ~1 min), not a replay of the whole match.
      // Without it, v90's FotMob live records make mustCoverTick re-post OLD goals whose ev: claim expired
      // (30-min TTL, v89) but whose mcgoal marker was never set (the feed posted them, not mustCover).
      // Skip goals scored >15 min before the live clock. Old genuinely-missed goals go via the manual post path.
      // 2026-11-20 (duplicate Ronaldo goal): the clock comes from fmClock(det) — it falls back to the latest event minute, so a non-numeric liveTime ("HT") no longer blinds the guard (parseInt("HT") = NaN let a 37-minute-old goal re-post). A non-numeric liveTime also floors the clock at 45.
      let curMin = fmClock(det);
      { const ltRaw = String(st.liveTime?.short ?? st.liveTime?.long ?? ""); if (Number.isNaN(parseInt(ltRaw, 10))) curMin = Math.max(curMin, 45); }
      // --- Goals (ongoing): one post per goal event, in match order ---
      // 2026-11-20 (duplicate Ronaldo goal): FotMob's events are NEWEST-FIRST, so the old index key mcgoal:<fmId>:<i> MOVED as later goals arrived (Ronaldo re-posted when Galeno arrived) and the score was counted up to index i in the newest-first array. Goals are now processed CHRONOLOGICALLY (ascending by time) and keyed by the stable mcGoalKey (minute + credited team + scorer); the score is FROZEN at the goal minute from the event's pre-goal homeScore/awayScore (mcGoalScore). The FT branch below reads det directly (fmScorersFrom), so it is unaffected by the sort.
      const evs = (det.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal").sort((a, b) => fmEventTime(a) - fmEventTime(b));
      if (evs.length && env.STATE.prefetch) await env.STATE.prefetch(evs.map((g, i) => mcGoalKey(rec.fmId, g, home, away, i))); // DO-quota batching (2026-11-19): this match's goal markers in 1 call (was 1 per goal)
      for (let i = 0; i < evs.length; i++) {
        try {
          const g = evs[i];
          const key = mcGoalKey(rec.fmId, g, home, away, i);
          if (await env.STATE.get(key)) continue;
          const min = fmMinStr(g);
          const player = (g.player && g.player.name) || "";
          if (!player) continue;
          const gMin = goalMin(min); // 2026-11-21 (class 14): true minute ("45+1" -> 46), not parseInt's 45; renamed (was goalMin) so it no longer shadows the helper
          const credited = g.isHome ? home : away;
          const pen = g.goalDescription === "Penalty" || g.suffix === "Pen";
          const og = g.ownGoal === true || g.suffix === "OG";
          const [h, a] = mcGoalScore(g, evs, i); // score FROZEN at this goal minute (pre-goal scores + 1 on the credited side)
          const ghs = String(h), gas = String(a);
          let raw;
          if (og) raw = `${player} ${min}' \u2014 Own goal, for ${credited}. ${home} ${ghs}\u2013${gas} ${away}. ${lgEn}`;
          else raw = `GOAL! ${min}' \u2014 ${player} scores for ${credited}. ${home} ${ghs}\u2013${gas} ${away}. ${lgEn}${pen ? " (pen)" : ""}`;
          const ar = toArabic(raw, "mustcover", { isFinal, isPlayoff });
          const gcard = CARD; // 2026-11-24 (sports audit, JSK–MCA FT card): capture with the caption — the API-Football verify below awaits before mcPublish reads the module-level CARD.
          if (!ar) { out.push({ fmId: rec.fmId, home, away, kind: "goal", idx: i, skip: koGatePass({ home, away, lgName: lgEn, isPlayoff }, lgEn, isFinal) || "gated" }); continue; } // 2026-11-24 (radical fix): the specific gate reason, not the bare word "gated"
          // 2026-11-25 (Leipzig Nusa 90+4' posted AFTER the FT post): never a live-goal post once the FT for this match is out. The FT branch above `continue`s when det shows finished; this catches FotMob finished-flag lag. The FT sweep stays the only post-FT goal route.
          try { if ((await env.STATE.get("ev:ft:fm" + rec.fmId)) || (await env.STATE.get("mcft:" + rec.fmId))) { await guardLog(env, "goal_after_ft", ar, ["mustcover", "fm" + rec.fmId]); out.push({ fmId: rec.fmId, home, away, kind: "goal", idx: i, min, player, skip: "goal-after-ft" }); continue; } } catch {}
          // 2026-11-24 (Al-Sadd Waad 22'): LATE-GOAL RECOVERY — the old blanket
          // stale guard (`curMin - gMin > 15` -> skip "stale", forever) is gone.
          // It discarded a real goal FotMob listed late (event lag) permanently:
          // every tick that could have posted Waad saw nothing, and the first
          // tick that saw it threw it away as stale; only the FT sweep could
          // still save it. A stale goal now posts live when NEITHER path has
          // posted it yet — the shared ev: claim (feed + mustCover, 6h TTL for
          // goals) proves that: held -> already posted, skip "stale-posted".
          // Not held -> genuinely missed, post it (mcPublish below still runs
          // the full atomic dedupe: mcgoal claimKey + evK2 + minute keys, so
          // a cross-path duplicate cannot slip through here). This is the FT
          // sweep's principle (marker + claims dedupe, no recency guard)
          // extended to the live window. The v90 re-post fear the old guard
          // addressed cannot fire inside a live match: goal claims live 6h
          // and a match lasts ~2h, so a posted goal's claim is always still
          // held while the match is ongoing. The fast path is untouched: a
          // fresh goal (curMin - gMin <= 15) posts immediately, exactly as
          // before — this branch only changes what happens to STALE goals.
          // CONTRACT CHANGE (deliberate — the 2-min settle hold reverted the
          // same day in this comment's old note broke 11 tests in
          // test-dup-goal-fix because the suite's contract was immediate
          // posting; that contract is now updated in the tests: a never-posted
          // goal posts late, live — only an already-posted one skips).
          if (!isNaN(curMin) && !isNaN(gMin) && curMin - gMin > 15) {
            let alreadyPosted = null;
            try { alreadyPosted = await env.STATE.get("ev:" + (await sha16(evKey("goal", ar)))); } catch {}
            if (alreadyPosted) { out.push({ fmId: rec.fmId, home, away, kind: "goal", idx: i, min, player, skip: "stale-posted" }); continue; }
            await guardLog(env, "late_goal_recovery", ar, ["mustcover", "min=" + min, "clock=" + curMin, "late_min=" + (curMin - gMin)]);
          }
          // 2026-11-21 (API-Football second verifier, Momo "اربطو"): EGY_BIG3 goals only
          // (rec.lg egy.1 -> 233, caf.champions -> 12 — the league is already known
          // here, no bundle scan). Runs AFTER toArabic, BEFORE mcPublish (resolve +
          // claims happen inside mcPublish). Fail open: only a PROVEN contradiction
          // drops the goal; a missing key, a mapping miss or any API error posts
          // exactly as today. Skipped in dry mode (100 req/day budget). Cap 8/tick.
          // A contradicted goal is marked handled (mcgoal marker set) so it never
          // retries and never burns API budget — it is proven false, not undecided.
          if (!dry && afVerifiedMc < AF_CAP && (rec.lg === "egy.1" || rec.lg === "caf.champions")) {
            afVerifiedMc++;
            const v = await verifyAfGoal(env, { home, away, hs: ghs, as: gas, league: lgEn }, gMin, credited, AF_LEAGUE[rec.lg]);
            if (v.v === "contradicted") {
              await guardLog(env, "af_drop_goal", ar, ["mustcover", v.why]);
              // 2026-11-24 (retraction fix): this marker is DO-ONLY on purpose
              // (no mcGoalIdxAppend) — the goal was NEVER posted, so it must never
              // appear in mcRetractCheck's / postedGoalMinutes' index, or a
              // VARX correction (or an HT/FT minute override) would fire for a
              // goal the page never published. Its retry-prevention works
              // through the DO copy + kc_claim, which is all it needs.
              try { if (env.STATE.putBatched) await env.STATE.putBatched(key, "1", { expirationTtl: 86400 }); else await env.STATE.put(key, "1", { expirationTtl: 86400 }); } catch {}
              out.push({ fmId: rec.fmId, home, away, kind: "goal", idx: i, min, player, skip: "af-drop" });
              continue;
            }
            if (v.v === "skip") await guardLog(env, "af_skip", ar, ["mustcover", v.why]);
            else if (v.v === "unknown") await guardLog(env, "af_unknown", ar, ["mustcover", v.why]);
            else await guardLog(env, "af_confirmed", ar, ["mustcover", v.why]);
          }
          const posted = await mcPublish(env, ar, "goal", top, ev, key, dry, gcard);
          if (posted && !isNaN(curMin) && !isNaN(gMin) && curMin - gMin > GOAL_LATE_SLA_MIN) await guardLog(env, "goal_late_post", ar, ["mustcover", "min=" + min, "clock=" + curMin, "late_min=" + (curMin - gMin)]);
          out.push({ fmId: rec.fmId, home, away, kind: "goal", idx: i, min, player, posted: !!posted, ...(posted ? {} : { skip: "publish" }), ...(posted && !isNaN(curMin) && !isNaN(gMin) && curMin - gMin > GOAL_LATE_SLA_MIN ? { late: true, lateMin: curMin - gMin } : {}) });
        } catch {}
      }
      // --- Red cards (ongoing): one post per red-card event, in match order ---
      // 2026-11-24 (Al-Sadd Waad 45+2'): red cards had NO mustCover branch at all —
      // the feed path was the only delivery route, so one missed actor post meant
      // no post, no retry, no log. Mirrors the goals loop above: same det, same
      // score (live header score at post time), same raw shape toArabic's red
      // branch already parses, same mcPublish chain. Nameless cards are
      // skipped early (v81: toArabic would return null anyway). No recency guard:
      // like the 24 Nov late-goal recovery, a never-posted red posts late — the
      // shared ev: claim (feed + mustCover) proves already-posted, and mcPublish
      // still runs the full atomic dedupe (mcred: claimKey + evK2 + minute keys).
      const reds = (det.content?.matchFacts?.events?.events || []).filter((x) => x && isRedCard(x)).sort((a, b) => fmEventTime(a) - fmEventTime(b));
      if (reds.length && env.STATE.prefetch) await env.STATE.prefetch(reds.map((r, i) => mcRedKey(rec.fmId, r, home, away, i)));
      for (let i = 0; i < reds.length; i++) {
        try {
          const r = reds[i];
          const key = mcRedKey(rec.fmId, r, home, away, i);
          if (await env.STATE.get(key)) continue;
          const rmin = fmMinStr(r);
          const rplayer = (r.player && r.player.name) || "";
          if (!rplayer) continue; // v81: nameless card is noise, the named rendering follows
          const rcredited = r.isHome ? home : away;
          const secondYellow = isSecondYellow(r); // always false today: FotMob carries no second-yellow discriminator
          const rraw = secondYellow ? `🟥 Second Yellow (off) ${rmin}' — ${rplayer} (${rcredited}). ${home} ${hs}–${as} ${away}. ${lgEn}` : `🟥 Red Card ${rmin}' — ${rplayer} (${rcredited}). ${home} ${hs}–${as} ${away}. ${lgEn}`;
          const rar = toArabic(rraw, "mustcover", { isFinal, isPlayoff });
          const rcard = CARD;
          if (!rar) { out.push({ fmId: rec.fmId, home, away, kind: "red", idx: i, skip: koGatePass({ home, away, lgName: lgEn, isPlayoff }, lgEn, isFinal) || "gated" }); continue; }
          const rposted = await mcPublish(env, rar, "red", top, ev, key, dry, rcard);
          out.push({ fmId: rec.fmId, home, away, kind: "red", idx: i, min: rmin, player: rplayer, posted: !!rposted, ...(rposted ? {} : { skip: "publish" }) });
        } catch {}
      }
      // 2026-11-24 (phantom Ronaldo 35'): RETRACTION — a goal this bot already
      // posted that FotMob later proves false gets a CORRECTION post (VARX
      // style, like the feed path's goal-cancelled posts). NEVER a silent
      // delete of a live Facebook post (deletion needs Momo's own order; the
      // DELETE calls in this file only cancel unpublished posts). Runs only
      // while the match is still live; at FT the FT post itself carries the
      // true scorers from FotMob. Scope: goals either path posted
      // (mcgoalidx: index — the match-keyed record of posted goals; the feed
      // path writes it too, via feedGoalMark since the 2026-11-24 radical
      // fix, so a feed-posted phantom IS retractable here).
      // Feed phantoms are also prevented pre-post (U3/U4
      // settle — a feed goal FotMob never lists can no longer post at all).
      try { const corr = await mcRetractCheck(env, det, rec, home, away, lgEn, ev, top, isFinal, curMin, dry, isPlayoff); for (const c of corr) out.push(c); } catch {}
    }
  }
  return out;
}
// 2026-11-24 (phantom Ronaldo 35'): check the goals this bot already posted for
// one match (mcgoalidx: index) against FotMob's CURRENT event list, and post a
// correction for any goal FotMob now proves false. A goal is "proven false"
// only on hard arithmetic proof — never on mere absence (absence is what lag
// looks like, and lag is what the late recovery above forgives):
//  (a) P1-style: a LATER FotMob goal's pre-goal score for the credited team is
//      below (posted goals for that team up to the claimed minute + 1) — had
//      the claimed goal existed, the later pre-goal score would be >= it; or
//  (b) scoreboard-agreement: FotMob's live header score for the credited team
//      is below that same count AND the header total equals the number of
//      FotMob goal events (scoreboard and event list agree with each other,
//      so the list is complete and the goal is genuinely absent, not lagging).
// Both triggers also require the clock to be >= min+15 (settle window: FotMob
// gets 15 minutes to list or correct the event). The correction is a VARX post
// (toArabic's VARX branch: "❌ إلغاء الهدف … في الدقيقة N" + current score),
// published via mcPublish kind "var" with its own once-only key
// mccorr:<fmId>:<min>:<teamKey>:<pk> (24h TTL via mcPublish) — a second tick
// never re-corrects. Never throws; no list API on STATE -> no retractions.
async function mcRetractCheck(env, det, rec, home, away, lgEn, ev, top, isFinal, curMin, dry, isPlayoff) { // isPlayoff: 2026-11-26 (Momo: Boca–Rivadavia) — a VAR retraction correction for a league playoff tie passes on one big team, like the goal it corrects
  const out = [];
  try {
    let keys = [];
    try { keys = await d1PostedTriplesAll(env, rec.fmId); } catch {} // D1 PRIMARY: posted_goals rows + DO/KV index union (a KV-only marker from a D1 outage is still seen); fail-open to [] = no correction posted, the safe direction
    if (!keys.length) return out;
    const goals = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
    const fmMin = (g) => (+g.time || 0) + (+g.overloadTime || 0);
    const homeK = teamKey(home).k, awayK = teamKey(away).k;
    const detHomeK = teamKey(det?.header?.teams?.[0]?.name || "").k;
    const detHomeIsScHome = !detHomeK || detHomeK === homeK;
    const sideK = (g) => { const fmHome = !!g.isHome; return (detHomeIsScHome ? fmHome : !fmHome) ? homeK : awayK; };
    const pre = (g) => { const h = +(g.homeScore ?? 0), a = +(g.awayScore ?? 0); return detHomeIsScHome ? [h, a] : [a, h]; };
    const ht = det?.header?.teams || [];
    let hh = null, ha = null;
    if (ht.length === 2) {
      const h0 = teamKey(ht[0]?.name || "").k, a0 = teamKey(ht[1]?.name || "").k;
      if (h0 === homeK && a0 === awayK) { hh = +ht[0].score || 0; ha = +ht[1].score || 0; }
      else if (h0 === awayK && a0 === homeK) { hh = +ht[1].score || 0; ha = +ht[0].score || 0; }
    }
    if (hh === null) { hh = goals.filter((g) => sideK(g) === homeK).length; ha = goals.filter((g) => sideK(g) === awayK).length; }
    let corrected = 0;
    for (const k of keys) {
      if (corrected >= 2) break; // at most 2 corrections per match per tick
      if (!Array.isArray(k) || k.length < 3) continue; // index entries are [min, teamKey, pk] triples (chronological, not lexicographic like the old list — order only decides which 2 corrections land first this tick; the rest follow next tick)
      const minStr = k[0], teamK = k[1], pk = k[2];
      const m = goalMin(minStr);
      if (Number.isNaN(m) || Number.isNaN(curMin) || curMin - m < 15) continue; // settle window: FotMob gets 15' to list/correct
      const corrKey = `mccorr:${rec.fmId}:${minStr}:${teamK}:${pk}`;
      try { if (await d1ClaimGetAny(env, corrKey)) continue; } catch {} // D1 claim first, then DO/KV (the mccorr: claim is D1-claimed by mcPublish when D1 is on)
      if (goals.some((g) => Math.abs(fmMin(g) - m) <= 2 && sideK(g) === teamK)) continue; // still listed (minute ±2) — not retracted
      const n = goals.filter((g) => fmMin(g) <= m && sideK(g) === teamK).length; // FotMob goals for this team up to the claimed minute
      const isHomeSide = teamK === homeK;
      let proven = false;
      for (const g of goals) { // (a) P1-style: a later goal's pre-score disproves the claimed goal
        if (fmMin(g) > m + 1) { const p = pre(g); if ((isHomeSide ? p[0] : p[1]) < n + 1) { proven = true; break; } }
      }
      if (!proven && (isHomeSide ? hh : ha) < n + 1 && hh + ha === goals.length) proven = true; // (b) scoreboard + event list agree, and both lack the goal
      if (!proven) continue;
      const credited = isHomeSide ? home : away;
      const rawTxt = `VARX ${minStr}' \u2014 ${credited}. ${home} ${hh}\u2013${ha} ${away}. ${lgEn}`;
      const ar = toArabic(rawTxt, "mustcover", { isFinal, isPlayoff });
      const ccard = CARD;
      if (!ar) continue;
      await guardLog(env, "goal_retracted", ar, ["mustcover", "min=" + minStr, "clock=" + curMin]);
      const posted = await mcPublish(env, ar, "var", top, ev, corrKey, dry, ccard);
      out.push({ fmId: rec.fmId, home, away, kind: "var", correction: true, min: minStr, player: pk, posted: !!posted, ...(posted ? {} : { skip: "publish" }) });
      if (posted) corrected++;
    }
  } catch {}
  return out;
}
// Publish helper for must-cover posts: resolve + tagify + card + koPublish chain.
// claimKey is the exactly-once key (mcgoal:<fmId>:<i> or mcft:<fmId>). Returns true
// when a post went out (or dry-run would post), false otherwise. Never throws.
async function mcPublish(env, ar, kind, top, ev, claimKey, dry, cardObj) { // cardObj (2026-11-24, sports audit, JSK–MCA FT card): the card captured with the caption by the caller — the module-level CARD is shared across concurrent invocations and can be replaced between toArabic and the publish chain (resolve() awaits inside this function). A caller that does not pass one falls back to CARD.
  try { ar = tagify(await resolve(ar, env)); } catch { return false; }
  if (isBanned(ar)) return false;
  const card = cardObj || CARD;
  let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/${kind}.jpg`;
  try {
    if (card) {
      for (const k of ["home", "away", "sub", "hsc", "asc"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, "");
      // 2026-11-25 (Nusa goal card rendered the literal placeholder "{{P:Antonio Nusa@@RB Leipzig}}"): the structured goal/red fields were never resolved — only home/away/sub/hsc/asc are. Resolve them the same way so no placeholder ever reaches a card URL.
      if (card.goal) { if (card.goal.player) card.goal.player = await resolve(card.goal.player, env); if (card.goal.team) card.goal.team = await resolve(card.goal.team, env); }
      if (card.red) { if (card.red.player) card.red.player = await resolve(card.red.player, env); if (card.red.team) card.red.team = await resolve(card.red.team, env); }
      if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, "espn");
      let merged = null; // 2026-11-21 item 56b: merged stats card restored on FT on this path too (FotMob/must-cover — the feed path alone would leave every FotMob FT on the standard card); HT unchanged here (standard card, as before — the merged HT card lives on the feed path only)
      if (kind === "ft" && card.hcr && card.acr && card.lgEn) { try { const st = await espnStatsFor(env, { home: card.homeEn, away: card.awayEn, league: card.lgEn, hs: card.hs, as: card.as }, "ft"); const mfmId = ev && String(ev.id || "").startsWith("fm") ? String(ev.id).slice(2) : null; const mdet = mfmId ? await fmDetails(env, mfmId) : null; const mg = verifyFtStats(mdet, st, "ft"); if (mg.ok && st) { const { _period, ...clean } = st; card.stats = clean; merged = statsCardUrl(kind, card); } else { await guardLog(env, "ft_stats_stale", ar, ["mustcover", mg.why, mfmId ? "fm" + mfmId : ""]); if (mg.holdable && !dry && mfmId) { const hn = await ftStatsHold(env, mfmId); if (hn <= 2) return false; await guardLog(env, "ft_stats_stale", ar, ["mustcover", "held_2ticks_degraded", "fm" + mfmId]); } } } catch {} } // 2026-11-24 (stale FT stats): same guard as the feed path — a stale FT block degrades to the plain FT card (never rendered, never drops the post); a not-yet-landed All block returns false so the next tick retries (bounded <=2 ticks, then plain). _period stripped before render.
      image = await cardImageFor(env, kind, card, "mustcover", dry, merged, ar); if (!image && !dry) { try { await guardLog(env, "post_text_only", ar, ["mustcover", kind]); } catch {} } // 2026-11-25: a post going out text-only must be loud in the guard log, never silent
    }
  } catch (e) { image = ""; try { await guardLog(env, "card_build_throw", ar, ["mustcover", kind, String(e && e.message || e).slice(0, 80)]); } catch {} } // 2026-11-25: a card-build throw must never keep the corrupt /img/*.jpg default — text-only + loud log instead
  if (dry) return true;
  CAP_TIER = top && kind === "ft" ? "A" : top && kind === "ko" ? "B" : "C";
  if (!(await dayCap(env, top && (kind === "ft" || kind === "ko")))) { CAP_TIER = ""; return false; }
  CAP_TIER = "";
  const prevCrit = CLAIM_CRIT; CLAIM_CRIT = !!top;
  let claimed = false;
  try { claimed = await claimOnce(env, claimKey, 30 * 60, "mustcover"); } catch { claimed = false; } // v89: TTL 6h -> 30 min (orphaned claims self-heal; see ev: claim)
  CLAIM_CRIT = prevCrit;
  if (!claimed) { await capUndo(env); return false; } // another isolate claimed it
  let evK2 = "", evK3 = ""; // 2026-11-16 (Momo: Germany-Netherlands FT posted twice — feed + must-cover, different dedupe keys) — FT + GOAL: also claim the feed path's shared ev: key (score-lines based) so the two paths are mutually exclusive. 2026-11-17: extended to goals (Ferguson OG + Schierhant posted twice, feed + must-cover) — same dual-dedupe defect as FT had. 2026-11-21 (duplicate Nice-PSG HT): extended to HT — the feed path already claims ev:sha16(evKey("ht", ar)) for HT, mustCover never did, so a feed HT 3 min after a mustCover HT posted twice. HT/FT/RED now use the 6h evClaimTtl like goals (2026-11-25 Sabah-Barcelona HT duplicate: the HT window is ~15 min but the feed keeps re-firing the actor item past it, and the 30-min claim expired while the 41-min-late re-attempt re-posted). 2026-11-21 (stable HT identity, v138/FT pattern): for ht evK2 is now the CANONICAL fixture key ev:ht:fm<fmId> (ev.id is "fm" + fmId — no caption text, no day, so a rendering divergence or a UTC-day-boundary split cannot re-open the double-post); evK3 is the text key as well (the feed path falls back to it when fmFindMatch finds no match).
  if ((kind === "ft" || kind === "goal" || kind === "ht" || kind === "red") && !dry) { try { evK2 = (kind === "ft" && ev && ev.id) ? ("ev:ft:" + ev.id) : (kind === "ht" && ev && ev.id) ? ("ev:ht:" + ev.id) : ("ev:" + (await sha16(evKey(kind, ar)))); /* 2026-11-20 RADICAL: same canonical FT key as the feed path (ev.id is "fm" + fmId) */ if (!(await claimOnce(env, evK2, evClaimTtl(kind), "mustcover"))) { await capUndo(env); await unclaim(env, claimKey); return false; } if (kind === "ht") { evK3 = "ev:" + (await sha16(evKey("ht", ar))); if (evK3 !== evK2 && !(await claimOnce(env, evK3, evClaimTtl(kind), "mustcover"))) { await capUndo(env); await unclaim(env, claimKey); await unclaim(env, evK2); return false; } } } catch {} } // v89: TTL 6h -> 30 min; 2026-11-20 (duplicate Ronaldo goal): GOALS keep 6h — the feed/mustCover cross-path dedupe must survive past 30 min; the claimKey is released on evK2 failure (it was orphaned for 30 min before). 2026-11-24 (Waad 45+2'): extended to red — a feed red and a mustCover red can never double-post. 2026-11-25 (duplicate Sabah-Barcelona HT): HT/FT/RED use 6h via evClaimTtl (same 41-min re-post as the feed path).
  let evgK2 = []; // 2026-11-17 v81: same minute-based claim as the feed path, generalized to all kinds (was goal-only in v74) — either claim hit blocks the post
  if (!dry) { try { const mk2 = await claimMinKeys(env, kind, ar, "mustcover", evClaimTtl(kind)); if (mk2 === null) { await capUndo(env); await unclaim(env, claimKey); if (evK2) await unclaim(env, evK2); if (evK3) await unclaim(env, evK3); return false; } evgK2 = mk2; } catch {} }
  let res = null;
  try { res = await koPublish(env, ar, image, top, ev, kind, ev && String(ev.id || "").startsWith("manual:") ? "manual" : "mustcover"); } catch { res = null; }
  if (!res || res.via === "guard_block" || res.via === "dup_block" || res.via === "quota_skip" || res.via === "make_cap" || res.via === "make_failed" || res.via === "ap_failed" || res.via === "budget") { await capUndo(env); await unclaim(env, claimKey); if (evK2) await unclaim(env, evK2); if (evK3) await unclaim(env, evK3); await unclaimAll(env, evgK2); return false; } // v89: also release the mc claimKey on publish failure — it was NOT released, so a Zernio-quota failure poisoned the goal/FT for 6h (Niger-Morocco Ouazane goal 22'). 2026-11-22: "budget" (subrequest limit) releases too — the next tick retries with a fresh budget instead of the FT being marked published (Real Madrid FT 22:03:58Z).
  // "make_accepted" / "ap_accepted": handed to a webhook (2xx only), delivery NOT verified — treated as handed off (mc claim set below, return true, no retry), NOT as a verified post. koPublish already guard-logged it honestly.
  try { const mkTtl = claimKey.startsWith("manual:ft:") ? 86400 * 5 : 86400; if (d1On(env) && !claimKey.startsWith("mcgoal:")) { try { await d1MarkClaim(env, claimKey, mkTtl); } catch (e) { await d1NoteFallback(env, "claim", claimKey, mkTtl, "1"); } } if (env.STATE.putBatched) await env.STATE.putBatched(claimKey, "1", { expirationTtl: mkTtl }); else await env.STATE.put(claimKey, "1", { expirationTtl: mkTtl }); await mcGoalIdxAppend(env, claimKey, mkTtl); } catch {} // batched via kc_mput; the claimOnce above is the exactly-once guard. 2026-11-24 (sports audit, duplicate Amputee final FT): the manual:ft: marker must outlive the 5-day manual:ft list — a 24h marker let the first tick after expiry re-post the FT (03:08:47Z, 24h01m after the original). 5 days = the list TTL; the list is also pruned after posting (manualFtTick), so this is the second guard. mcGoalIdxAppend is a no-op unless the key is mcgoal: (goals only — the retraction/minute readers use the per-match index, not markers).
  return true;
}

// every {{T:..}} / {{P:name@@team}} placeholder -> verified Arabic (resolveNames), then the pre-publish guard fixes
async function resolveCheap(txt, env) {
  const names = [...new Set([...txt.matchAll(/\{\{([TP]):(.+?)\}\}/g)].map((m) => m[1] + m[2]))];
  if (names.length) { const { got } = await resolveNames(names, env); for (const tn of names) txt = txt.split(`{{${tn[0]}:${tn.slice(1)}}}`).join(got[tn]); }
  txt = txt.replace(/لـال/g, "لل").replace(/لـ(?=\S)/g, "ل");
  txt = txt.replace(/#\[\[(.+?)\]\]/g, (_, x) => "#" + guardText(x).text.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, ""));
  return guardText(txt).text;
}
const xl = (L, txt, size, col, g, x, y, fo = "", tr2 = "") => txt && L.push(`l_text:Cairo@google_${size}_700${fo}:${cenc(guardText(txt, true).text)},co_rgb:${col}${tr2}/fl_layer_apply,g_${g},x_${x},y_${y}`);
// Cloudinary rejects URLs over ~6.1K chars: chain long layer lists by uploading intermediate images (unsigned preset kahwa_br, folder kahwa_br)
function xurlSplit(L, cap = 5600) { // pure chunking (same loop xurlBig used inline): each chunk renders < ~5800 chars incl. the ~120-char URL overhead
  const chunks = []; let i = 0;
  while (i < L.length) { const chunk = []; let len = 120; while (i < L.length && len + L[i].length < cap) { len += L[i].length + 1; chunk.push(L[i++]); } chunks.push(chunk); }
  return chunks;
}
async function xurlBig(type, L, baseOverride, pre) { // baseOverride: full base public_id (emerald bases are root-level, not kahwa_<type>); pre: leading transform (w_1080 for 4320 bases)
  const base0 = baseOverride || `kahwa_${type}`;
  const mk = (base, chunk) => `https://res.cloudinary.com/l7scqr2u/image/upload/${pre ? pre + "/" : ""}${chunk.join("/")}/q_86/${base}.jpg`;
  const one = mk(base0, L); if (one.length < 5800) return one;
  let h = 0; for (const c of L.join("/")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  let base = base0; const chunks = xurlSplit(L);
  for (let ci = 0; ci < chunks.length; ci++) {
    const url = mk(base, chunks[ci]);
    if (ci === chunks.length - 1) return url;
    const id = `${type}_${h.toString(36)}_${ci + 1}`, fd = new FormData();
    fd.append("upload_preset", "kahwa_br"); fd.append("public_id", `kahwa_br/${id}`); fd.append("file", url); // explicit kahwa_br/ folder in the id: the preset does NOT force it (verified 24 Nov 2026: a bare id uploads root-level, so the old bare-id + kahwa_br/ reference 404d every chained card)
    let pid = `kahwa_br/${id}`;
    try { const r = await fetch("https://api.cloudinary.com/v1_1/l7scqr2u/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({})); if (j.public_id) pid = j.public_id; } catch {}
    base = pid;
  }
}
const xurl = (type, L) => `https://res.cloudinary.com/l7scqr2u/image/upload/${L.join("/")}/q_86/kahwa_${type}.jpg`;
async function send2(env, kind, message, dry, out, image = "") {
  message = tagify(message);
  if (isBanned(message)) return;
  if (!threeClockOk(message)) { await guardLog(env, "three_clock_missing", message, [kind]); if (!dry) return; } // user rule: every time = الجزائر | غرينتش | السعودية
  if (!dry && !(await dayCap(env, CAP_EXEMPT))) return;
  out.push({ kind, message, image });
  if (dry || env.ENABLED2 !== "true" || !env.MAKE_WEBHOOK2) return;
  { const bp = await bufferPost(env, message, image); if (bp) { if (bp !== true) await capUndo(env); else if (fpIsNU(kind)) fpNote(kind, message.split("\n")[0], { sub: FP_SUB, lg: FP_SUB.split(":")[1] || "" }); return; } }
  const mon = "count2:" + new Date().toISOString().slice(0, 7), c = parseInt((await env.STATE.get(mon)) || "0");
  if (c >= parseInt(env.MONTHLY_CAP2 || "450")) { await capUndo(env); return; }
  await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
  if (fpIsNU(kind)) fpNote(kind, message.split("\n")[0], { sub: FP_SUB, lg: FP_SUB.split(":")[1] || "", via: "make" });
  await fetch(image && env.MAKE_WEBHOOK3 ? env.MAKE_WEBHOOK3 : env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, link: "", image }) });
}


// ---- Cups: who qualified, next opponent, and a "cup map" of the day's ties ----
const CUPS = [
  { k: "caf.champions", ar: "دوري أبطال إفريقيا" }, { k: "caf.confed", ar: "كأس الكونفدرالية الإفريقية" },
  { k: "uefa.champions", ar: "دوري أبطال أوروبا" }, { k: "uefa.europa", ar: "الدوري الأوروبي" }, { k: "uefa.europa.conf", ar: "دوري المؤتمر الأوروبي" },
  { k: "eng.fa", ar: "كأس الاتحاد الإنجليزي" }, { k: "eng.league_cup", ar: "كأس الرابطة الإنجليزية" }, { k: "esp.copa_del_rey", ar: "كأس ملك إسبانيا" },
  { k: "ita.coppa_italia", ar: "كأس إيطاليا" }, { k: "ger.dfb_pokal", ar: "كأس ألمانيا" }, { k: "fra.coupe_de_france", ar: "كأس فرنسا" },
  { k: "caf.nations", ar: "كأس أمم إفريقيا" }, { k: "fifa.world", ar: "كأس العالم" },
];
const ROUND_AR = { "preliminary-round": "الدور التمهيدي", "first-preliminary-round": "الدور التمهيدي الأول", "second-preliminary-round": "الدور التمهيدي الثاني",
  "first-round": "الدور الأول", "second-round": "الدور الثاني", "third-round": "الدور الثالث", "fourth-round": "الدور الرابع", "fifth-round": "الدور الخامس",
  "round-of-64": "دور الـ64", "round-of-32": "دور الـ32", "round-of-16": "ثمن النهائي", "knockout-round-playoffs": "الملحق المؤهل لثمن النهائي",
  "playoff-round": "الملحق", "quarterfinals": "ربع النهائي", "semifinals": "نصف النهائي", "final": "النهائي",
  "finals": "النهائي", "round-of-128": "دور الـ128", "qualifying-round": "الدور التأهيلي", "first-qualifying-round": "الدور التأهيلي الأول",
  "second-qualifying-round": "الدور التأهيلي الثاني", "third-qualifying-round": "الدور التأهيلي الثالث", "play-off-round": "الملحق" };
// 2026-10-27 cup winner fix: one-match super cups use season slugs like "2026-french-super-cup" / "2026-uefa-super-cup" / "2026-english-fa-community-shield"
const CUP_FINAL_RE = /^(?:finals?|\d{4}-[a-z0-9-]*(?:super-?cup|supercoppa|supercopa|community-shield|charity-shield|trophee-des-champions))$/;
const roundAr = (slug) => ROUND_AR[slug] || (CUP_FINAL_RE.test(slug || "") ? "النهائي" : "");
const cupNorm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// ESPN notes: "2nd Leg - Tied on aggregate - USMA win 8-7 on penalties", "Arsenal advance 8-7 on penalties", "2nd Leg - Arsenal advance 4-2 on aggregate", "WIL win on away goals"
function cupNote(note) {
  for (const seg of (note || "").split(/\s+-\s+/)) {
    const m = seg.trim().match(/^(.+?)\s+(?:wins?|advances?)\b\s*(.*)$/i); if (!m) continue;
    const sc = m[2].match(/(\d+)\s*-\s*(\d+)\s+on\s+(aggregate|penalties|pens)/i);
    return { team: m[1].trim(), pens: sc && /pen/i.test(sc[3]) ? `${sc[1]}-${sc[2]}` : "", agg: sc && /agg/i.test(sc[3]) ? `${sc[1]}-${sc[2]}` : "", away: /away goals/i.test(m[2]) };
  }
  return null;
}
// which competitor the note names: full/short name, nickname, city or ESPN abbreviation ("USMA", "EST", "TVA"); null when unclear (never guess)
function cupSide(n, h, a) {
  n = cupNorm(n); if (!n) return null;
  const keys = (c) => [c.team?.displayName, c.team?.shortDisplayName, c.team?.name, c.team?.location, c.team?.abbreviation].map(cupNorm).filter(Boolean);
  const hit = (c) => keys(c).some((k) => k === n || (n.length >= 4 && k.length >= 4 && (` ${k} `.includes(` ${n} `) || ` ${n} `.includes(` ${k} `))));
  const hh = hit(h), aa = hit(a); return hh && !aa ? "h" : aa && !hh ? "a" : null;
}
async function cupDay(env, lg, day) {
  const key = `cup:${lg}:${day}`; const c = await env.STATE.get(key, "json"); if (c) return c;
  let ev = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    ev = (j.events || []).map((e) => { const co = e.competitions?.[0] || {}, cs = co.competitors || [];
      const h = cs.find((x) => x.homeAway === "home") || {}, a = cs.find((x) => x.homeAway === "away") || {};
      const sr = co.series, slug = e.season?.slug || "";
      const note = (co.notes || []).map((n) => n.headline || n.text || "").join(" - ");
      const stx = `${e.status?.type?.name || ""} ${e.status?.type?.description || ""} ${e.status?.type?.detail || ""}`;
      const ko = e.status?.type?.state === "post" && !/league|group|regular/.test(slug) && !/postpon|cancel|abandon|suspend|delay/i.test(stx);
      let win = null, agg = "", pens = "", away = false;
      if (ko) {
        if (sr && sr.totalCompetitions > 1) { if (sr.completed) { const w = (sr.competitors || []).find((x) => x.winner); if (w) { win = w.id === h.id ? "h" : w.id === a.id ? "a" : null;
          const l = (sr.competitors || []).find((x) => !x.winner); agg = w && l ? `${w.aggregateScore}-${l.aggregateScore}` : ""; } } }
        else win = h.winner ? "h" : a.winner ? "a" : null;
        const N = cupNote(note), ns = N ? cupSide(N.team, h, a) : null; // note wording: win|wins|advance|advances (ESPN changed it in 2025-26)
        if (N && (ns || win)) { if (ns) win = ns; if (N.pens) pens = N.pens; else if (N.agg) agg = N.agg; else if (N.away) away = true; }
        const hso = h.shootoutScore != null && h.shootoutScore !== "" ? +h.shootoutScore : NaN, aso = a.shootoutScore != null && a.shootoutScore !== "" ? +a.shootoutScore : NaN;
        if (Number.isFinite(hso) && Number.isFinite(aso) && hso !== aso) { // shootout scores are the most reliable winner signal (ESPN series/competitor winner flags were wrong e.g. Al-Merrikh v Horoya 24 Oct 2026)
          const so = hso > aso ? "h" : "a";
          if (ns && ns !== so) win = null; // note and shootout disagree -> never post a possibly wrong winner
          else { win = so; pens = `${Math.max(hso, aso)}-${Math.min(hso, aso)}`; }
        }
      }
      return { id: e.id, date: e.date, st: e.status?.type?.state, slug, home: h.team?.displayName, away: a.team?.displayName, hid: h.id, aid: a.id,
        hs: h.score, as: a.score, hl: h.team?.logo || "", al: a.team?.logo || "", hso: h.shootoutScore ?? "", aso: a.shootoutScore ?? "", win, agg: agg.replace(/\.0/g, ""), pens, ag: away }; });
  } catch {}
  if (!ev.length) { const fb = await fotmobCupDay(env, lg, day); if (fb) ev = fb; else ev.fmDead = true; } // ESPN dead/empty -> FotMob (2026-11-16); both dead -> [] + fmDead flag, never null (4 callers iterate it)
  if (!ev.fmDead) await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ev.some((e) => e.st !== "post") || ev.legUnknown ? 600 : 86400 });
  return ev;
}
async function nextMatch(env, lg, tid, after) {
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/teams/${tid}/schedule?fixture=true`, EH)).json();
    const e = (j.events || []).find((x) => Date.parse(x.date) > Date.parse(after) + 3600000); if (!e) return null;
    const cs = e.competitions?.[0]?.competitors || [], o = cs.find((x) => x.id !== String(tid) && x.team?.id !== String(tid));
    return { date: e.date, opp: o?.team?.displayName || "", home: cs.find((x) => x.homeAway === "home")?.id === String(tid) };
  } catch { return null; }
}
async function cupRun__0(env, dry = false, only = null) {
  const out = [], now = Date.now(), days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const dz = cxDZ(now), POOL = [...CUPS, ...CUPS_WIN.filter((c) => !cxOff(env, c.k) && cxFlag(env, c.flag) && dz >= c.from && dz <= c.to)];
  const slot = Math.floor(now / 300000), list = only ? [...CUPS, ...CUPS_WIN].filter((c) => c.k === only) : [POOL[(2 * slot) % POOL.length], POOL[(2 * slot + 1) % POOL.length]];
  let posted = false;
  for (const C of list) for (const day of days) { BAN_UAE_NT = uaeOk(env, C.k);
    const ev = await cupDay(env, C.k, day); if (ev.fmDead) out.push({ lg: C.k, day, skip: "cupday null" }); if (!ev.length) continue;
    const ko = ev.filter((e) => e.win);
    const anyPop = ev.some((e) => popular(e.home) || popular(e.away));
    // 1) one post per decided tie with a popular team
    for (const e of ko) {
      const W = e.win === "h" ? e.home : e.away, L = e.win === "h" ? e.away : e.home, wid = e.win === "h" ? e.hid : e.aid;
      const qk = "q:" + e.id, qk2 = "q2:" + C.k + "|" + cupNorm(e.home) + "|" + cupNorm(e.away) + "|" + day; // source-agnostic dedupe: the same tie must not post twice if the source flips ESPN<->FotMob
      if (!C.all && !(popular(W) || popular(L))) continue;
      if (C.slugRe && !C.slugRe.test(e.slug || "")) continue;
      if (isBanned(`${e.home} ${e.away}`)) { if (!dry) { await env.STATE.put(qk, "rule", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "rule", { expirationTtl: 2592000 }); } continue; } // never anything with UAE/Israel
      if (posted) break; // one post per run (50-subrequest limit; the next run takes the next tie)
      if (!dry && ((await env.STATE.get(qk)) || (await env.STATE.get(qk2)))) continue;
      if (!dry && now - Date.parse(e.date) > 4.5 * 3600000) { await env.STATE.put(qk, "old", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "old", { expirationTtl: 2592000 }); continue; } // user rule 2026-10-26: never post stale results (kickoff must be < 4.5h ago)
      if (/third-place|3rd-place/.test(e.slug || "")) { if (!dry) { await env.STATE.put(qk, "3rd", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "3rd", { expirationTtl: 2592000 }); } continue; } // a 3rd-place winner did not "qualify"
      const rAr = (C.rmap && C.rmap[e.slug]) || roundAr(e.slug), fin = rAr === "النهائي", rnd = rAr ? ` (${rAr})` : "";
      let nx = fin || String(wid).startsWith("fm") ? null : await nextMatch(env, C.k, wid, e.date); // FotMob ids have no ESPN schedule (and could collide with another team's ESPN id)
      if (nx && nx.opp && isBanned(nx.opp)) nx = { banned: 1 }; // next opponent banned: no next-match line (never mention it)
      const mq = (x) => String(x || "").replace(/^(\d+)-(\d+)$/, "$1 مقابل $2"); // "8 مقابل 7": a bare "8-7" is drawn reversed (7-8) by Cloudinary's RTL text layer
      const how = e.pens ? `بركلات الترجيح ${mq(e.pens)} بعد التعادل ${e.agg ? `${e.agg} في مجموع المباراتين` : `${e.hs}-${e.as}`}` : e.ag ? `بقاعدة الهدف خارج الديار (${e.agg})` : e.agg ? `بمجموع المباراتين ${e.agg}` : "";
      const howC = e.agg && !e.pens && !e.ag ? `بمجموع المباراتين ${mq(e.agg)}` : how; // card text
      const so = (v) => (v !== "" && v != null ? ` (${v})` : "");
      const nxt = nx && nx.opp ? `🔜 المباراة القادمة في ${C.ar}:\n⚽ ${nx.home ? `${tr(W)} × ${tr(nx.opp)}` : `${tr(nx.opp)} × ${tr(W)}`}\n${DAYS_AR[new Date(Date.parse(nx.date) + 3600000).getUTCDay()]} ${new Date(Date.parse(nx.date) + 3600000).getUTCDate()} ${MON_DZ[new Date(Date.parse(nx.date) + 3600000).getUTCMonth()]}\n${times3(nx.date)}`
        : fin || (nx && nx.banned) ? "" : C.nx ? `🔜 ${C.nx}.` : "🔜 المنافس القادم يتحدد بالقرعة.";
      const head = fin ? `🏆 ${tr(W)} يتوج بلقب ${C.ar} على حساب ${tr(L)}` : `✅ ${tr(W)} يتأهل في ${C.ar}${rnd} على حساب ${tr(L)}`;
      const msg = await resolveCheap(`${head}${how ? " " + how : ""}\n\n${tr(e.home)} ${e.hs}${so(e.hso)}\n${tr(e.away)} ${e.as}${so(e.aso)}${e.pens ? "\n(ركلات الترجيح بين القوسين)" : ""}\n\n${nxt ? nxt + "\n\n" : ""}#[[${C.ar}]] #[[${tr(W)}]] ${TAIL}`, env);
      const job = { C: { k: C.k, ar: C.ar, logo: C.logo || CX_LOGO[C.k] || "cup", nx: C.nx || "" }, e, W, L, wid, rAr, fin, rnd, howC, nx, msg, t: Date.now() };
      if (dry || env.CUPS_X === "false") await cxCupJob(env, job, dry, out); // previews (and CUPS_X=false) render inline
      else { // live: queue the card; the cups slot (fresh invocation, own 50-subrequest budget) renders and publishes it within 15 min
        const Q = JSON.parse((await env.STATE.get("cxq")) || "[]"); Q.push(job); await env.STATE.put("cxq", JSON.stringify(Q.slice(-20)), { expirationTtl: 86400 });
        out.push({ kind: "queued", lg: C.k, id: e.id });
      }
      posted = true;
      if (!dry) { await env.STATE.put(qk, "1", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "1", { expirationTtl: 2592000 }); }
    }
    // 2) cup map: once all of the day's matches are over, list every decided tie of the day
    if (false && ko.length >= 2 && anyPop && ev.every((e) => e.st === "post")) { // replaced by bracketRun (once per completed round)
      const mk = `cm:${C.k}:${day}`; if (!dry && (await env.STATE.get(mk))) continue;
      const rows = ko.slice(0, 18).map((e) => { const W = e.win === "h" ? e.home : e.away, L = e.win === "h" ? e.away : e.home;
        const sc = e.pens ? `ت.ج ${e.pens}` : e.ag ? `${e.agg} خ.د` : e.agg ? e.agg : `${Math.max(+e.hs, +e.as)}-${Math.min(+e.hs, +e.as)}`;
        return { t: `✅ ${tr(W)} ✖️ ${tr(L)} (${sc})`, i: `${tr(W)}  (${sc})  ${tr(L)}` }; });
      const rnd = roundAr(ko[0].slug);
      const msg = await resolveCheap(`🗺️ خريطة ${C.ar}${rnd ? " - " + rnd : ""}\nالمتأهلون:\n\n${rows.map((r) => r.t).join("\n")}\n\n#[[${C.ar}]] ${TAIL}`, env);
      const it = (await resolveCheap(rows.map((r) => r.i).join("\n"), env)).split("\n");
      const ttl = `خريطة ${C.ar}${rnd ? " - " + rnd : ""}`; const IL = []; xl(IL, ttl, csz(ttl, 1500, 40), "FFFFFF", "north", 0, 212);
      const cols = it.length > 9 ? 2 : 1, per = Math.ceil(it.length / cols), fs = cols > 1 ? 26 : 36;
      for (let c = 0; c < cols; c++) xl(IL, it.slice(c * per, (c + 1) * per).join("\n"), fs, "FFFFFF", "north_east", cols > 1 ? 70 + c * 500 : 110, 300, `_left_line_spacing_${cols > 1 ? 8 : 6}`);
      xl(IL, "المتأهل على اليمين", 26, "FFD400", "south", 0, 120);
      await send2(env, "cupmap", msg, dry, out, await xurlBig("qual", IL));
      if (!dry) await env.STATE.put(mk, "1", { expirationTtl: 2592000 });
    }
  }
  return out;
}


// ---- Visual cup bracket (R16 -> final) from Wikipedia "NTeamBracket" templates; base kahwa_bracket (card-space/bracket_base.py) ----
// Posted ONCE per completed round (user rule 2026-10-26): when a round has every tie decided and that round wasn't posted yet.
const BR_SLOTS = {"r16_L0a": [63, 262, 114, 135], "r16_L0b": [63, 298, 114, 135], "r16_L1a": [63, 440, 114, 135], "r16_L1b": [63, 476, 114, 135], "r16_L2a": [63, 618, 114, 135], "r16_L2b": [63, 654, 114, 135], "r16_L3a": [63, 796, 114, 135], "r16_L3b": [63, 832, 114, 135], "qf_L0a": [220, 351, 100, 285], "qf_L0b": [220, 387, 100, 285], "qf_L1a": [220, 707, 100, 285], "qf_L1b": [220, 743, 100, 285], "sf_La": [367, 529, 94, 429], "sf_Lb": [367, 565, 94, 429], "r16_R0a": [1017, 262, 114, 945], "r16_R0b": [1017, 298, 114, 945], "r16_R1a": [1017, 440, 114, 945], "r16_R1b": [1017, 476, 114, 945], "r16_R2a": [1017, 618, 114, 945], "r16_R2b": [1017, 654, 114, 945], "r16_R3a": [1017, 796, 114, 945], "r16_R3b": [1017, 832, 114, 945], "qf_R0a": [860, 351, 100, 795], "qf_R0b": [860, 387, 100, 795], "qf_R1a": [860, 707, 100, 795], "qf_R1b": [860, 743, 100, 795], "sf_Ra": [713, 529, 94, 651], "sf_Rb": [713, 565, 94, 651], "f_a": [525, 529, 140, 610], "f_b": [525, 565, 140, 610], "champ": [540, 338, 214, 0]}; // key -> [name_cx, top_y, name_w, score_cx]
const BR_W = { r16: 185, qf: 165, sf: 125, f: 210, champ: 210 };
const BR_PAGES = { "uefa.champions": "UEFA Champions League knockout phase", "uefa.europa": "UEFA Europa League knockout phase",
  "uefa.europa.conf": "UEFA Conference League knockout phase", "caf.champions": "CAF Champions League knockout stage", "caf.confed": "CAF Confederation Cup knockout stage", "ita.coppa_italia": "Coppa Italia" };
function parseBracket(w) {
  const i = w.search(/\{\{\s*\d+TeamBracket/); if (i < 0) return null;
  let depth = 0, j = i; for (; j < w.length; j++) { if (w.startsWith("{{", j)) { depth++; j++; } else if (w.startsWith("}}", j)) { depth--; j++; if (!depth) break; } }
  const t = w.slice(i, j + 1).replace(/<!--[\s\S]*?-->/g, "");
  if (/\|\s*RD\d+-team\d+\s*=/.test(t)) { // named-parameter style (e.g. 8TeamBracket-2Leg)
    const clean = (v) => { v = v || ""; for (let k = 0; k < 4; k++) v = v.replace(/\{\{\s*nowrap\s*\|((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/gi, "$1"); return v.replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "").trim(); };
    const P = {}; for (const m of t.matchAll(/^\s*\|\s*(RD\d+-(?:team|score)[\w-]*)\s*=\s*(.*)$/gm)) P[m[1]] = m[2];
    const out = [];
    for (let r = 1; P[`RD${r}-team1`] !== undefined || P[`RD${r}-team01`] !== undefined; r++)
      for (let k = 1; ; k += 2) {
        const key = (n) => (P[`RD${r}-team${n}`] !== undefined ? n : String(n).padStart(2, "0"));
        if (P[`RD${r}-team${key(k)}`] === undefined) break;
        const side = (n) => { const raw = P[`RD${r}-team${key(n)}`] || "", sc = P[`RD${r}-score${key(n)}-agg`] ?? P[`RD${r}-score${key(n)}`] ?? "";
          return { t: clean(raw).replace(/'''/g, "").replace(/\s*\(.*?\)\s*/g, "").trim(), w: raw.includes("'''"), s: clean(sc).replace(/'''/g, "").trim() }; };
        out.push([side(k), side(k + 1)]);
      }
    return out;
  }
  const seeds = /\|\s*seeds\s*=\s*(y|yes)/i.test(t), above = /\|\s*above\s*=\s*(y|yes)/i.test(t);
  const rows = [];
  for (let line of t.split("\n")) {
    if (!/^\s*\|/.test(line) || /^\s*\|[^|]*=/.test(line.replace(/\[\[[^\]]*\]\]|\{\{[^}]*\}\}/g, ""))) continue;
    line = line.replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "");
    const f = line.trim().replace(/^\|/, "").split("|").map((x) => x.trim()); if (above) f.shift(); else if (f[0] === "") f.shift();
    const per = f.length / 2; if (per < 2 || per !== Math.floor(per)) continue;
    const side = (k) => { const a = f.slice(k * per, (k + 1) * per), nm = a[seeds ? 1 : 0] || "", sc = a.slice(seeds ? 2 : 1);
      return { t: nm.replace(/'''/g, "").replace(/\s*\(.*?\)\s*/g, "").trim(), w: nm.includes("'''"), s: (sc[sc.length - 1] || "").replace(/'''/g, "").replace(/\s+/g, " ").trim() }; };
    rows.push([side(0), side(1)]);
  }
  return rows;
}
async function bracketRun__0(env, dry = false, only = null, y0f = null) {
  const out = [], d = new Date(), y0 = y0f || (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);
  const dzb = cxDZ(Date.now()), brOn = (c) => { const F = BR_FIXED[c.k]; return F ? cxFlag(env, F.flag) && (only || (dzb >= F.from && dzb <= F.to)) : !!BR_PAGES[c.k]; };
  for (const C of [...CUPS, ...CUPS_WIN.filter((c) => BR_FIXED[c.k])].filter((c) => brOn(c) && (!only || c.k === only))) { BAN_UAE_NT = uaeOk(env, C.k);
    let w = "";
    try { const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(BR_FIXED[C.k] ? BR_FIXED[C.k].title : `${y0}–${String(y0 + 1).slice(2)} ${BR_PAGES[C.k]}`)}&prop=wikitext&format=json&redirects=1&formatversion=2`, EH)).json(); w = j.parse?.wikitext || ""; } catch { continue; }
    const rows = parseBracket(w); if (!rows || rows.length < 7) continue;
    if (rows.some((m) => m.some((x) => isBanned(x.t || "")))) { out.push({ lg: C.k, skip: "banned team in bracket" }); continue; } // UAE/Israel: whole bracket skipped
    const last = rows.slice(-15), n = last.length;
    const R = n >= 15 ? { r16: last.slice(0, 8), qf: last.slice(8, 12), sf: last.slice(12, 14), f: last[14] } : { r16: [], qf: last.slice(-7, -3), sf: last.slice(-3, -1), f: last[last.length - 1] };
    const done = (list) => list.length > 0 && list.every((m) => m[0].t && m[1].t && (m[0].w || m[1].w));
    const rounds = [["r16", R.r16], ["qf", R.qf], ["sf", R.sf], ["f", [R.f]]].filter(([, l]) => done(l)).map(([k]) => k);
    if (!rounds.length) continue;
    const sig = rounds.join(","), sk = `br:${C.k}:${y0}`;
    if (!dry && (await env.STATE.get(sk)) === sig) continue; // already posted after this round
    const put = [];
    const place = (round, list, per) => list.forEach((m, i) => { const sd = i < per ? "R" : "L", k = i % per;
      m.forEach((x, ab) => x.t && put.push({ key: round === "sf" ? `sf_${sd}${ab ? "b" : "a"}` : `${round}_${sd}${k}${ab ? "b" : "a"}`, w: BR_W[round], x })); });
    place("r16", R.r16, 4); place("qf", R.qf, 2); place("sf", R.sf, 1);
    R.f.forEach((x, ab) => x.t && put.push({ key: ab ? "f_b" : "f_a", w: BR_W.f, x }));
    const champ = R.f.find((x) => x.w && x.t); if (champ) put.push({ key: "champ", w: BR_W.champ, x: { ...champ, s: "" }, c: true });
    const names = (await resolveCheap(put.map((p) => tr(p.x.t)).join("\n"), env)).split("\n");
    const IL = []; xl(IL, C.ar, 32, "FFFFFF", "north", 0, 150);
    if (CAF_LG.has(C.k) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[C.k], 170, "north", 0, 700));
    const vy = (ty, sz) => ty + Math.max(0, Math.round((36 - sz * 1.55) / 2));
    const BR_SHORT = { "باريس سان جيرمان": "باريس س.ج", "ماميلودي صنداونز": "صنداونز", "أتلتيكو مدريد": "أتلتيكو", "بايرن ميونخ": "بايرن", "الترجي الرياضي التونسي": "الترجي", "الأهلي المصري": "الأهلي", "الزمالك المصري": "الزمالك", "النهضة البركانية": "نهضة بركان", "الوداد الرياضي": "الوداد", "الرجاء الرياضي": "الرجاء", "توتنهام هوتسبير": "توتنهام", "سبورتينغ لشبونة": "سبورتينغ", "نيوكاسل يونايتد": "نيوكاسل", "مانشستر يونايتد": "مان يونايتد", "مانشستر سيتي": "مان سيتي", "باير ليفركوزن": "ليفركوزن", "بوروسيا دورتموند": "دورتموند", "مولودية الجزائر": "المولودية", "اتحاد العاصمة": "اتحاد العاصمة", "شباب بلوزداد": "بلوزداد", "شبيبة القبائل": "الشبيبة" };
    const shortNm = (n) => { n = BR_SHORT[n] || n; if ([...n].length > 15) { const w = n.split(" "); n = w.length > 2 ? w.slice(0, 2).join(" ") : n; } return n; };
    put.forEach((p, i) => { const [cx, ty, nw, scx] = BR_SLOTS[p.key], nm = p.c ? names[i] : shortNm(names[i]);
      if (p.c) { const sz = Math.max(16, Math.min(26, Math.floor((nw - 8) / (0.52 * Math.max(1, [...nm].length))))); xl(IL, nm, sz, "0A0A14", "north", cx - 540, ty + Math.max(0, Math.round((36 - sz * 1.55) / 2))); return; }
      const sz = Math.max(10, Math.min(17, Math.floor((nw - 10) / (0.56 * Math.max(1, [...nm].length)))));
      xl(IL, nm, sz, p.x.w ? "FFFFFF" : p.x.s ? "8A93A6" : "FFFFFF", "north", cx - 540, vy(ty, sz));
      if (p.x.s) { const sv = p.x.s.replace(/\s*\(.*$/, ""), ss = sv.length > 2 ? 13 : 18; xl(IL, sv, ss, p.x.w ? "FFD400" : "8A93A6", "north", scx - 540, vy(ty, ss)); } });
    { const pa = (R.f[0].s.match(/\((\d+)\)/) || [])[1], pb = (R.f[1].s.match(/\((\d+)\)/) || [])[1];
      if (pa && pb) xl(IL, `ركلات الترجيح ${Math.max(+pa, +pb)} مقابل ${Math.min(+pa, +pb)}`, 20, "FFD400", "north", 0, BR_SLOTS.f_b[1] + 48); }
    const RN = { r16: "ثمن النهائي", qf: "ربع النهائي", sf: "نصف النهائي", f: "النهائي" }, lastR = rounds[rounds.length - 1];
    const block = (title, list) => list.filter((m) => m[0].t && m[1].t).length ? `${title}:\n` + list.filter((m) => m[0].t && m[1].t).map((m) => `${m[0].w ? "✅ " : ""}${tr(m[0].t)} ${m[0].s} - ${m[1].s} ${tr(m[1].t)}${m[1].w ? " ✅" : ""}`.replace(/ {2,}/g, " ")).join("\n") : "";
    const txt = [block("ثمن النهائي", R.r16), block("ربع النهائي", R.qf), block("نصف النهائي", R.sf), block("النهائي", [R.f])].filter(Boolean).join("\n\n");
    const head = champ ? `🏆 ${tr(champ.t)} بطل ${C.ar}` : `🗺️ خريطة ${C.ar} بعد نهاية ${RN[lastR]}`;
    const msg = await resolveCheap(`${head}\n\n${txt}\n\n#[[${C.ar}]] ${TAIL}`, env);
    const bimg = await xurlBig(n >= 15 ? "bracket" : "bracket8", IL);
    await cxPublish(env, "bracket", msg, bimg, dry ? "" : "@card", dry, out, { lg: C.k }); // 9:16 made only if the story plan accepts it
    if (!dry) await env.STATE.put(sk, sig, { expirationTtl: 31536000 });
  }
  return out;
}

async function fixturesRun(env, dry = false) {
  const out = [], now = new Date(), day = ymd(now), fk = "fx:" + day;
  if (!dry && env.FIXTURES_CARD !== "true") { try { out.push({ fpDaily: await fpDaily(env) }); } catch {} return out; } // audit 2026-10-28: big-match day (story cap 15) + feed-plan mega windows still need the 07:00 fixture fetch // user 2026-10-26/27: no fixtures photo card (replaced by the fixtures reel)
  if (!dry && (await env.STATE.get(fk))) return out;
  const blocks = [], all = []; let total = 0;
  for (const L of ESPN_LG) {
    let ev = (await espnEvents(env, L.k, day, 1800)).filter((e) => ymd(new Date(e.date)) === day && e.home && e.away);
    ev.sort((a, b) => (b.pop || popular(b.home) || popular(b.away)) - (a.pop || popular(a.home) || popular(a.away)) || a.date.localeCompare(b.date));
    ev = ev.slice(0, Math.max(0, 22 - total)); if (!ev.length) continue; total += ev.length;
    ev.sort((a, b) => a.date.localeCompare(b.date)); all.push(...ev);
    blocks.push(`🏆 ${L.ar}\n` + ev.map((e) => `⚽ ${tr(e.home)} × ${tr(e.away)}\n${times3(e.date)}`).join("\n"));
  }
  if (!blocks.length) return out;
  const head = `📅 أبرز مباريات اليوم ${DAYS_AR[now.getUTCDay()]} ${now.getUTCDate()} ${MON_DZ[now.getUTCMonth()]} ${now.getUTCFullYear()}`;
  const msg = await resolveCheap(`${head}\n\n${blocks.join("\n\n")}\n\n#أبرز_مباريات_اليوم ${TAIL}`, env);
  const pk = (e) => (popular(e.home) || popular(e.away) ? 2 : 0) + (e.pop ? 1 : 0);
  const pick = all.slice().sort((a, b) => pk(b) - pk(a)).slice(0, 6).sort((a, b) => a.date.localeCompare(b.date));
  const nm = (await resolveCheap(pick.map((e) => `${tr(e.home)} × ${tr(e.away)}`).join("\n"), env)).split("\n");
  const IL = []; xl(IL, `${DAYS_AR[now.getUTCDay()]} ${now.getUTCDate()} ${MON_DZ[now.getUTCMonth()]} ${now.getUTCFullYear()}`, 40, "FFFFFF", "north", 0, 212);
  const step = pick.length ? Math.min(118, Math.floor(650 / pick.length)) : 0;
  pick.forEach((e, i) => {
    xl(IL, nm[i], csz(nm[i], 900, 40), "FFFFFF", "north", 0, 300 + i * step);
    xl(IL, `غرينتش ${hhmm(e.date, 0)}`, 34, "FFD400", "north", 0, 300 + i * step + 50); xl(IL, `الجزائر ${hhmm(e.date, 1)}`, 24, "DDE2F0", "north", 290, 300 + i * step + 56); xl(IL, `السعودية ${hhmm(e.date, 3)}`, 24, "DDE2F0", "north", -290, 300 + i * step + 56);
  });
  if (!dry && all.some((e) => isTopMatch(e.home, e.away))) await spBig(env); // big-match day -> 15 stories
  await send2(env, "fixtures", msg, dry, out, await xurlBig("fixtures", IL));
  if (!dry) await env.STATE.put(fk, "1", { expirationTtl: 172800 });
  return out;
}

async function coachOf(env, team) {
  const k = "coach2:" + team; const c = await env.STATE.get(k); if (c !== null) return c;
  let name = "";
  try {
    const H = { headers: { "user-agent": "KahwaBot/1.0 (monobb558@gmail.com)" } };
    // national teams: the "<team> football club" search returns "List of football clubs in ..." (no manager) — try the national-team page first
    const isNT = (() => { try { return !!NAT_ISO[teamKey(team).k]; } catch { return false; } })();
    const queries = isNT ? [team + " national football team", team + " football club"] : [team + " football club"];
    for (const q of queries) {
      if (name) break;
      const s = await (await fetch(`https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=3&srsearch=${encodeURIComponent(q)}`, H)).json();
      const hit = (s.query?.search || []).find((x) => !/^List of/i.test(x.title));
      const title = hit?.title;
      if (!title) continue;
      const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&format=json&prop=wikitext&section=0&redirects=1&page=${encodeURIComponent(title)}`, H)).json();
      const m = (j.parse?.wikitext?.["*"] || "").match(/\|\s*(?:manager|head ?coach|coach)\s*=\s*([^\n]*)/i);
      if (m) { const l = m[1].match(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/); name = (l ? l[1] : m[1].replace(/<[^>]*>|\{\{[^}]*\}\}/g, "")).replace(/\s*\(.*?\)\s*/g, "").trim(); }
    }
  } catch {}
  if (name.length > 40 || /[{}|=]/.test(name)) name = "";
  await env.STATE.put(k, name, { expirationTtl: name ? 259200 : 21600 });
  return name;
}
// 2026-11-23 (sports audit, River–Lanús lineup): FotMob's coach field
// carried "Uruguayan Football Federation" — a federation, not a person —
// and it was posted as the coach. A coach string naming a federation,
// association or national team is data corruption, never a coach: fall
// back to coachOf (Wikipedia) and omit the line if that also fails.
function badCoachName(s) { return !s || /f[eé]d[eé]ration|association|football\s+association|اتحاد|منتخب|national\s+team/i.test(String(s)); }
const POSRANK = { G: 0, D: 1, M: 2, F: 3 };
const POSGRP_AR = ["حراسة", "دفاع", "وسط", "هجوم"];
const groupedLines = (lines, xi) => { const out = []; let g = -1; lines.forEach((ln, i) => { const gi = POSRANK[xi[i].pos] ?? 3; if (gi !== g) { g = gi; out.push(`— ${POSGRP_AR[gi]} —`); } out.push(ln); }); return out.join("\n"); };
const FMUA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));
async function fotmobReferee(env, home, away, dateYmd) { // -> {name, country, cc} | null; FotMob (free, no key); cached per match in KV 48h; fail-closed null
  const hk = teamKey(home).k, ak = teamKey(away).k;
  if (!hk || !ak) return null;
  const key = `ref:${hk}::${ak}:${dateYmd}`;
  try { const c = await env.STATE.get(key); if (c) { const j = JSON.parse(c); return j && j.name ? j : null; } } catch {}
  let ref = null;
  try {
    for (const d of [dateYmd, ymdShift(dateYmd, 1), ymdShift(dateYmd, -1)]) {
      const j = await (await fetch(`https://www.fotmob.com/api/data/matches?date=${d}`, FMUA)).json();
      let mid = null;
      for (const lg of (j?.leagues || [])) { for (const m of (lg.matches || [])) { const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k; if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) { mid = m.id; break; } } if (mid) break; } // either orientation (a source may list home/away swapped)
      if (!mid) continue;
      const det = await (await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA)).json();
      const r = det?.content?.matchFacts?.infoBox?.Referee;
      if (r?.text) ref = { name: r.text, country: r.country || "", cc: r.countryCode || "" };
      break;
    }
  } catch {}
  try { await env.STATE.put(key, JSON.stringify(ref || { miss: 1 }), { expirationTtl: 172800 }); } catch {}
  return ref;
}
async function refereeLine(env, home, away, dateYmd) { // -> "⚽ الحكم: سيموني سوزا (إيطاليا)" | ""; fail-closed: omitted when the name cannot be rendered in Arabic
  const ref = await fotmobReferee(env, home, away, dateYmd);
  if (!ref || !ref.name) return "";
  const raw = `⚽ الحكم: ${pl(ref.name, ref.country || "")}${ref.country ? ` (${tr(ref.country)})` : ""}`;
  const line = await resolve(raw, env);
  if (!line || /\{\{/.test(line) || /[A-Za-z]/.test(line)) return "";
  return line;
}
async function lineupRun(env, dry = false) {
  const out = [], day = ymd(new Date());
  for (const L of ESPN_LG.filter((x) => !x.src)) {
    const ev = await espnEvents(env, L.k, day);
    for (const e of ev) {
      const mins = (Date.parse(e.date) - Date.now()) / 60000;
      if (e.st !== "pre" || mins > 45 || mins < -5 || !(popular(e.home || "") || popular(e.away || ""))) continue; // v83 2026-11-17 (radical, Tanzania-Nigeria + Malawi-Egypt): the 75-min window posted PREDICTED XIs as "التشكيلة الرسمية" — both line-ups went out 69-70 min before kickoff, before the official XI is announced (~60 min). 45 min gives the sources 15 min of slack after the announcement.
      // 2026-11-26 (Momo: lineup gate = both-big): a posted lineup promises coverage (kickoff + goals + FT), so it posts only for a tie the SAME koGatePass the KO/goal/FT path uses lets through. The Argentina playoff one-big exception (PR #33 + #35) still applies: a gated "argentina" tie is re-checked after koArgPlayoff resolves the round from FotMob, exactly like kickoffTick — a Clausura playoff tie posts its lineup, a regular-season one-big tie does not.
      const luLg = LG_EN[L.k] || L.k;
      let luGate = koGatePass({ home: e.home || "", away: e.away || "", lgName: luLg, stage: e.stage || "" }, luLg);
      if (luGate === "argentina") { try { const evW = { home: e.home || "", away: e.away || "", lgName: luLg, stage: e.stage || "" }; if (await koArgPlayoff(env, evW)) luGate = koGatePass({ ...evW, isPlayoff: true }, luLg); } catch {} }
      if (luGate) continue;
      if (!dry && (await env.STATE.get("lu:" + e.id))) continue;
      const eid = String(e.id).startsWith("fm") ? await espnIdFor(env, L.k, day, e.home, e.away) : e.id; // FotMob-first (2026-11-16): lineups come from the ESPN summary FIRST, FotMob lineups if ESPN has no XI (2026-11-16 fallback) — resolve the ESPN event id on demand
      if (!eid) continue;
      let j; try { j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/summary?event=${eid}`, EH)).json(); } catch { continue; }
      let ro = (j.rosters || []).map((r) => ({ team: r.team?.displayName, home: r.homeAway === "home", f: r.formation, xi: (r.roster || []).filter((p) => p.starter).map((p) => ({ n: p.athlete?.displayName, j: p.jersey, pos: (p.athlete?.position || {}).abbreviation || "" })) }));
      if (ro.length !== 2 || ro.some((r) => r.xi.length !== 11)) { // 2026-11-16 (radical, Somalia-Ghana + Sudan-Senegal): ESPN's summary carries NO XI in the pre-match window for CAF qualifiers — the lineup was skipped entirely. FotMob HAS the full XI (11 starters + formation + coach). Fall back to it instead of skipping.
        ro = [];
        try {
          const fmId = String(e.id).startsWith("fm") ? String(e.id).slice(2) : "";
          if (fmId) { const det = await fmDetails(env, fmId); ro = fmLineupsFrom(det); }
          if (ro.length !== 2 || ro.some((r) => r.xi.length !== 11)) ro = await fmLineupsByTeams(env, e.home, e.away, ymd(new Date(e.date))); // 2026-11-17 v85 (Niger-Morocco): the fm-id fallback above NEVER fires for ESPN-sourced leagues (caf.nations_qual etc. — e.id is an ESPN id), so the line-up was skipped even though FotMob had the XI. Resolve the FotMob match by teams + date instead.
        } catch {}
      }
      if (ro.length !== 2 || ro.some((r) => r.xi.length !== 11)) continue;
      // 2026-11-26 (sports audit, Boca–Rivadavia predicted XI): ESPN carries no predicted flag, so a predicted XI can reach here as a full 11. A starter who is suspended/injured for this match (FotMob's unavailable list) proves the XI is predicted/stale — skip this tick (no lu: marker is set, so it retries with the confirmed XI). Fail-open: any lookup failure skips the check, never the lineup.
      try {
        const un = await fmUnavailableNames(env, e.home, e.away, ymd(new Date(e.date)));
        if (un && un.size && ro.some((r) => r.xi.some((p) => un.has((playerKey(p.n || "").split(" ").pop() || ""))))) { await guardLog(env, "lineup_unavailable", `${e.home} vs ${e.away} — a listed starter is unavailable (suspended/injured)`, [e.id]); continue; }
      } catch {}
      const srcXi = new Map(ro.map((r) => [r.team, [...r.xi]])); // source (tactical) order for the emerald card — the kit keeps it within each group; the text caption below keeps the jersey-sorted order
      ro.sort((a, b) => b.home - a.home);
      for (const r of ro) { r.xi.sort((a, b) => (POSRANK[a.pos] ?? 9) - (POSRANK[b.pos] ?? 9) || (a.j || 99) - (b.j || 99)); if (!r.coach || badCoachName(r.coach)) r.coach = await coachOf(env, r.team); if (badCoachName(r.coach)) r.coach = ""; } // FotMob already carries the coach (authoritative, from the match data) — keep it; coachOf fills in only when empty. 2026-11-23: a federation name in the coach field (River–Lanús) is rejected and re-resolved, never posted.
      const side = (r, ic) => `${ic} ${tr(r.team)}${r.f ? ` (${r.f})` : ""}:\n${r.xi.map((p) => `${p.j}. ${pl(p.n, r.team)}`).join("، ")}${r.coach ? `\n🎽 المدرب: ${pl(r.coach, r.team)}` : ""}`;
      const refLine = await refereeLine(env, ro[0].team, ro[1].team, ymd(new Date(e.date))); // owner 2026-11-15: referee on the lineup caption (FotMob)
      const msg = await resolveCheap(`📋 التشكيلة الرسمية | ${tr(ro[0].team)} × ${tr(ro[1].team)}\n🏆 ${L.ar}\n\n${side(ro[0], "🔵")}\n\n${side(ro[1], "⚪")}${refLine ? `\n\n${refLine}` : ""}\n\n${times3(e.date)}\n\n#[[${tr(ro[0].team)}]] #[[${tr(ro[1].team)}]] #[[${L.ar}]] #التشكيلة_الرسمية ${TAIL}`, env);
      const im = (await resolveCheap([tr(ro[0].team), tr(ro[1].team), ro[0].xi.map((p) => `${p.j}. ${pl(p.n, ro[0].team)}`).join("\n"), ro[1].xi.map((p) => `${p.j}. ${pl(p.n, ro[1].team)}`).join("\n"), ro[0].coach ? pl(ro[0].coach, ro[0].team) : "-", ro[1].coach ? pl(ro[1].coach, ro[1].team) : "-"].join("\n@@\n"), env)).split("\n@@\n");
      // 2026-11-24 emerald swap: the lineup card is the 06-lineups emerald template (same post, new design); legacy base kahwa_lineup stays behind CARD_TEMPLATE=legacy
      let luImage = "";
      if (EMERALD_ON(env)) {
        try {
          const luXi = (src, lines) => { const byJ = new Map(); for (const ln of lines) { const m = ln.match(/^(\d+)\.\s*(.*)$/); if (m) byJ.set(Number(m[1]), m[2]); } return (src || []).map((p) => ({ n: byJ.get(p.j) ?? p.n, j: p.j, pos: p.pos })); }; // names mapped by jersey: the translated lines are in jersey-sorted order, the card takes the source order
          const luData = { lg: L.ar, date: e.date,
            home: { en: ro[0].team, ar: im[0], formation: ro[0].f || "", coach: im[4] === "-" ? "" : im[4], xi: luXi(srcXi.get(ro[0].team), im[2].split("\n")) },
            away: { en: ro[1].team, ar: im[1], formation: ro[1].f || "", coach: im[5] === "-" ? "" : im[5], xi: luXi(srcXi.get(ro[1].team), im[3].split("\n")) } };
          const url = await emeraldLineupsUrl(env, luData);
          luImage = dry ? url : await firstGoodImage([url]);
          if (!dry && !luImage) await guardLog(env, "emerald_card_fail", msg, ["lineup", "firstGoodImage-empty"]);
        } catch (err) { await guardLog(env, "emerald_card_fail", msg, ["lineup", String(err && err.message || err).slice(0, 80)]); luImage = ""; } // loud fail: text-only post, never the legacy lineup card
      } else {
        const IL = [];
        xl(IL, L.ar, 32, "FFD400", "north", 0, 152); // competition name (owner 2026-11-14: world-class cards carry it)
        const flagL = async (team, gx, y) => { const cr = await crestFor(env, team); if (!cr) return; IL.push(cr.flag ? `l_fetch:${b64u(cr.u)},w_84,h_56,c_fit,r_6/fl_layer_apply,g_north,x_${gx},y_${y}` : `l_fetch:${b64u(cr.u)},w_84,h_84,c_pad,b_rgb:00000000/fl_layer_apply,g_north,x_${gx},y_${y}`); };
        await flagL(ro[0].team, 270, 176); await flagL(ro[1].team, -270, 176);
        xl(IL, `${im[0]}${LR(ro[0].f)}`, csz(im[0], 380, 40), "FFD400", "north_east", 80, 240); xl(IL, `${im[1]}${LR(ro[1].f)}`, csz(im[1], 380, 40), "FFD400", "north_west", 80, 240);
        xl(IL, groupedLines(im[2].split("\n"), ro[0].xi), 24, "FFFFFF", "north_east", 80, 295, "_left_line_spacing_-8"); xl(IL, groupedLines(im[3].split("\n"), ro[1].xi), 24, "FFFFFF", "north_west", 80, 295, "_right_line_spacing_-8");
        if (ro[0].coach) xl(IL, `المدرب: ${im[4]}`, csz(im[4] + "xxxxxxx", 420, 32), "FFD400", "north_east", 80, 908);
        if (ro[1].coach) xl(IL, `المدرب: ${im[5]}`, csz(im[5] + "xxxxxxx", 420, 32), "FFD400", "north_west", 80, 908);
        xl(IL, `الجزائر ${hhmm(e.date, 1)} | غرينتش ${hhmm(e.date, 0)} | السعودية ${hhmm(e.date, 3)}`, 24, "FFFFFF", "north", 0, 958);
        if (CAF_LG.has(L.k) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[L.k], 88, "north_west", 378, 46)); // official competition logo between the KAHWA badge and the title
        luImage = await xurlBig("lineup", IL);
      }
      CAP_EXEMPT = isTopMatch(e.home, e.away); const topLu = CAP_EXEMPT, n0 = out.length;
      CAP_TIER = topLu ? "B" : "D"; // second-tier lineups are the first thing dropped near the daily cap
      await send2(env, "lineup", msg, dry, out, luImage);
      CAP_EXEMPT = false; CAP_TIER = "";
      if (!dry && topLu && out.length > n0) await env.STATE.put(luKey(ro[0].team, ro[1].team), "1", { expirationTtl: 6 * 3600 }); // -> its kickoff card is skipped
      if (!dry && topLu && out.length > n0 && env.ENABLED2 === "true") { try { await postStory(env, { kind: "lineup", big: true, until: Date.parse(e.date) + 10 * 60000 }, msg.split("\n")[0], out[out.length - 1].image); } catch {} }
      if (!dry && out.length > n0) await env.STATE.put("lu:" + e.id, "1", { expirationTtl: 172800 }); // 2026-11-16: only mark done when the post actually went out — a failed send2 must not block the retry (Greece-Serbia + Switzerland-Scotland lineups)
      if (!dry && out.length > n0) await mcWrite(env, { day, espnId: String(eid), fmId: String(e.id).startsWith("fm") ? String(e.id).slice(2) : "", home: e.home, away: e.away, lg: L.k, lgAr: L.ar, ko: e.date }); // lineup posted = coverage promised (kickoff + goals + FT), even if the live list misses the match
      if (dry) return out;
    }
  }
  return out;
}

// TV-style top scorers card (v2, approved 2026-10-26): one card per big league, posted right after its round ends (with the table)
const LG_LOGO = { "eng.1": 23, "esp.1": 15, "ita.1": 12, "ger.1": 10, "fra.1": 9, "uefa.champions": 2 };
const b64u = (u) => btoa(u).replace(/\+/g, "-").replace(/\//g, "_");
async function scorersCard(env, L, dry, out) {
  if (!LG_LOGO[L.k]) return;
  let top = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/statistics`, EH)).json();
    top = ((j.stats || []).find((c) => c.name === "goalsLeaders")?.leaders || []).filter((l) => l.athlete?.displayName && l.athlete.team?.id).slice(0, 5);
  } catch {}
  if (top.length < 5) return;
  const rk = []; top.forEach((l, i) => rk.push(i && Math.round(l.value) === Math.round(top[i - 1].value) ? rk[i - 1] : i + 1));
  const names = (await resolveCheap(top.map((l) => `${pl(l.athlete.displayName, l.athlete.team.displayName)}|${tr(l.athlete.team.displayName)}`).join("\n"), env)).split("\n").map((x) => x.split("|"));
  if (names.length !== 5 || names.some((n) => n.length !== 2 || /[A-Za-z]/.test(n.join("")))) return; // clean Arabic only
  const d = new Date(), sub = `${L.ar} · حتى ${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const fitS = (s, w, max) => Math.max(28, Math.min(max, Math.floor(w / (0.5 * Math.max(1, [...s].length)))));
  const IL = [], img = (u, w, g, x, y) => IL.push(`l_fetch:${b64u(u)},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const num = (n, size, col, cx, y) => xl(IL, String(n), size, col, "north_west", Math.round(cx - 0.29 * size * String(n).length), y);
  const crest = (l) => `https://a.espncdn.com/i/teamlogos/soccer/500/${l.athlete.team.id}.png`;
  img(`https://a.espncdn.com/i/leaguelogos/soccer/500-dark/${LG_LOGO[L.k]}.png`, 150, "north_east", 60, 150);
  xl(IL, sub, fitS(sub, 620, 38), "FFD400", "north_east", 230, 232);
  const g0 = Math.round(top[0].value);
  img(crest(top[0]), 210, "north_east", 90, 385);
  xl(IL, names[0][0], fitS(names[0][0], 460, 70), "140A28", "north_east", 360, 405);
  xl(IL, names[0][1], 40, "3C1E46", "north_east", 360, 500);
  num(g0, 170, "140A28", 205, 360);
  const lab = g0 === 1 ? "هدف" : g0 === 2 ? "هدفان" : g0 <= 10 ? "أهداف" : "هدفًا";
  xl(IL, lab, 40, "140A28", "north_west", Math.round(205 - 0.27 * 40 * lab.length), 565);
  for (let i = 1; i < 5; i++) { const y = 670 + (i - 1) * 150, l = top[i];
    num(rk[i], 48, "140A28", 980, y + 36);
    img(crest(l), 96, "north_east", 164, y + 17);
    xl(IL, names[i][0], fitS(names[i][0], 430, 50), "FFFFFF", "north_east", 290, y + 5);
    xl(IL, names[i][1], 32, "BEC3E1", "north_east", 290, y + 72);
    num(Math.round(l.value), 70, "FFFFFF", 200, y + 22); }
  const lines = top.map((l, i) => `${["🥇", "🥈", "🥉"][rk[i] - 1] || rk[i] + "."} ${names[i][0]} (${names[i][1]}) - ${goalsAr(Math.round(l.value))}`);
  const msg = `⚽ ترتيب هدافي ${L.ar}\n\n${lines.join("\n")}\n\n#[[${L.ar}]] #ترتيب_الهدافين ${TAIL}`;
  if (SC_CAPTURE) { const im = await xurlBig("br/scorers2_base", IL); SC_CAPTURE.res = { image: im, lead: `⚽ هداف المسابقة: ${names[0][0]} (${names[0][1]}) - ${goalsAr(g0)}`, msg }; return; } // album capture (no post)
  await send2(env, "scorers", (await resolveCheap(msg, env)), dry, out, await xurlBig("br/scorers2_base", IL));
}
// 2026-11-24 (standings round-complete fix, Momo: "بعد نهاية كل جولة"):
// the old gate (played yesterday + no matches today/tomorrow, daily 10:00)
// guessed "round over" from the calendar and lagged 4 days (ALG round 10)
// to 16 days (ARG round 16) on congested calendars. New gate: the round is
// COMPLETE when (a) no match is live, (b) no match is scheduled within the
// next 24h, (c) the last FT is >118 min ago (ESPN lag — same constant as the
// table2 118-min gate), and (d) the table has been unchanged for 2h (settle).
// Dedupe is by ROUND NUMBER, not by date. Runs on the mU%15===5 slot
// (15-min cadence, opposite phase from table2Tick's :10 slot) + the daily
// 09:00 UTC backstop; the events fetch is KV-cached (3600s) and the standings
// fetch happens only after the events gate passes, so a quiet tick costs a
// few cached reads, not a full multi-league scan. A round that never gets a
// clear 24h window is skipped in favour of the latest round (the table is
// never wrong, just the latest) — same trade-off as table2Tick's roundEnds.
const ST_SETTLE_MS = 2 * 3600000, ST_FRESH_MS = 14 * 86400000, ST_FT_MIN_MS = 118 * 60000, ST_AHEAD_MS = 24 * 3600000;
const ST_ZONE_AR = { A: "أ", B: "ب", C: "ج", D: "د", E: "هـ", F: "و" };
function stTableSig(rows) { // -> {rnd, sig}: rnd = max games played (the "round" in the caption); sig = top-8 points snapshot
  const rnd = Math.max(0, ...rows.map((r) => r.g || 0));
  return { rnd, sig: rows.slice(0, 8).map((r) => `${r.r}:${r.p}`).join("|") };
}
function stRoundGate(ev, now) { // pure: events [{date, st}] -> {ok, lastFT} | {skip}
  if (!ev || !ev.length) return { skip: "no events" };
  if (ev.some((e) => e.st === "in")) return { skip: "match live" };
  const done = ev.filter((e) => e.st === "post");
  if (!done.length) return { skip: "no done matches" };
  const lastFT = Math.max(...done.map((e) => Date.parse(e.date) || 0));
  if (!lastFT) return { skip: "no done matches" };
  if (now - lastFT < ST_FT_MIN_MS) return { skip: "too soon after FT" };
  if (now - lastFT > ST_FRESH_MS) return { skip: "stale round" };
  if (ev.some((e) => e.st === "pre" && Date.parse(e.date) > now && Date.parse(e.date) <= now + ST_AHEAD_MS)) return { skip: "matches within 24h" };
  return { ok: true, lastFT };
}
// 2026-11-26 (standings after every round, Momo 09:07 CET — Argentina playoffs):
// the 24 Nov gate dedupes by ROUND NUMBER (max games played). In the Clausura
// the group tables FREEZE at 16 games when the regular season ends, so after
// every playoff round the gate passes, the settle passes, and the round key
// st:round:arg.1:<zone>:16 is already sealed — NOTHING posts for the whole
// playoff phase. A playoff "round" has no round number: it is a STAGE (8th
// finals / QF / SF / Final), detected from the FotMob tournamentStage that
// fotmobEvents already carries on ev[].stage (the ESPN fallback carries no
// stage — no stage, no playoff post, fail closed). REWORK 26 Nov (Momo
// 10:23 CET "طبق التوصية انا موافق" — the big-channels verdict is unanimous:
// NOBODY re-posts the frozen table after a playoff round; TNT/ESPN post the
// qualified teams + the next-round bracket): the post is the QUALIFIED TEAMS
// for the next round + the NEXT-ROUND PAIRINGS, one post per stage per zone,
// TEXT-ONLY (the emerald end-round card renders "نهاية الجولة N" and cannot
// carry a stage label, so no card is promised here). Winners + pairings come
// from ONE FotMob leagues call (id 112, season 2026): playoff.rounds[]
// .matchups[] carries the authoritative winner (TRAP: matches[].home.winner
// is false for BOTH teams on a shoot-out — Vélez–Belgrano 2-2, pens 3-1,
// winner 10079 — never use it); the next round is rounds[idx+1] by array
// order, never a hardcoded stage string. Pairing dates are NOT posted: the
// feed's next-round utcTime is a placeholder (all 26 Nov QF ties read
// 2026-11-29T00:00:00Z with matchDateTbd — the real times live only on
// TNT/ESPN), so a date line would be invented. If the pairings are
// incomplete and the stage is younger than 12h, the post WAITS (no seal,
// next tick retries); at 12h+ it posts the qualified list alone. Regular-
// season behaviour is unchanged; other leagues have no playoff phase in
// season (single-table round-robins), so the branch is arg.1-only by
// design — see the PR report for the open scope question.
const ST_PLAYOFF_AR = { "8th-finals": "ثمن النهائي", "quarterfinals": "ربع النهائي", "semifinals": "نصف النهائي", "final": "النهائي" };
function stPlayoffKey(s) { // "Clausura - 8th Finals" -> "8th-finals"; regular-season strings -> "" (ARG_PLAYOFF_RE is the PR #33 round signal)
  const m = String(s || "").match(ARG_PLAYOFF_RE); if (!m) return "";
  const t = m[1].toLowerCase();
  if (/^8th/.test(t)) return "8th-finals";
  if (/^quarter/.test(t)) return "quarterfinals";
  if (/^semi/.test(t)) return "semifinals";
  return "final";
}
function stPlayoffStage(ev, now) { // pure: events [{date, st, stage}] -> the playoff stage shared by the done matches of the last 72h, or ""
  const done = (ev || []).filter((e) => e.st === "post")
    .map((e) => ({ t: Date.parse(e.date) || 0, k: stPlayoffKey(e.stage) }))
    .filter((e) => e.t && now - e.t >= 0 && now - e.t <= 72 * 3600000)
    .sort((a, b) => b.t - a.t);
  if (!done.length || !done[0].k) return "";
  if (done.some((e) => e.k && e.k !== done[0].k)) return ""; // two stages inside 72h (rounds <24h apart, gate never cleared between them) — fail closed; the later stage posts once the earlier ages out
  return done[0].k;
}
const ST_PLAYOFF_NEXT = { "8th-finals": "quarterfinals", "quarterfinals": "semifinals", "semifinals": "final", "final": null };
const ST_PLAYOFF_PAIRINGS_WAIT_MS = 12 * 3600000; // pairings incomplete + stage <12h old: wait for the last tie to be drawn, do not post the qualified list alone yet (the 4th QF tie landed ~10h after Boca's win, 26 Nov)
const ST_PLAYOFF_ZONE_ALIAS = { "gimnasia lp": "gimnasia la plata" }; // FotMob short form -> ESPN table form (the ONLY zone-match gap among the 8 QF teams, verified live 26 Nov — the other 7 resolve by teamKey alone; "Instituto (Córdoba)" matches because teamKey strips parens)
function stZoneKey(name) { // teamKey of a FotMob playoff name, mapped to the ESPN table's key space
  const k = teamKey(name).k; return ST_PLAYOFF_ZONE_ALIAS[k] || k;
}
async function fmArgLeague(env) { // FotMob leagues payload (id 112, season 2026) — the single source for playoff winners + next-round pairings. Per-invocation memo (env, fresh per tick, same pattern as fmDetails); null on any failure. The OLD /api/leagues?id= endpoint 404s — /api/data/leagues is the working one (verified live 26 Nov).
  try {
    env = env || {};
    if (!env.__fmArgLeague) {
      env.__fmArgLeague = (async () => { try { const r = await fetch("https://www.fotmob.com/api/data/leagues?id=112&season=2026", FMUA); if (!r.ok) return null; return await r.json(); } catch { return null; } })();
    }
    return await env.__fmArgLeague;
  } catch { return null; }
}
function stPlayoffParseLeague(j) { // pure: FotMob leagues payload -> { rounds: [{ stage, matchups: [{ home, away, homeId, awayId, winnerId, finished, matchId }] }] }. Skips {} TBD slots (no teams yet). Winner is matchup.winner / aggregatedWinner (TRAP: matches[].home.winner is false for BOTH teams on a shoot-out — Vélez–Belgrano 2-2, pens 3-1, winner 10079 — never use it).
  const rounds = [];
  for (const r of ((j && j.playoff && j.playoff.rounds) || [])) {
    const ms = [];
    for (const m of (r.matchups || [])) {
      if (!m || !m.homeTeam || !m.awayTeam) continue; // {} TBD slot — the tie is not drawn yet
      const mm = (m.matches || [])[0] || {};
      ms.push({ home: m.homeTeam, away: m.awayTeam, homeId: m.homeTeamId, awayId: m.awayTeamId, winnerId: m.winner ?? m.aggregatedWinner ?? null, finished: mm.status ? mm.status.finished === true : false, matchId: mm.matchId || null });
    }
    rounds.push({ stage: r.stage || "", matchups: ms });
  }
  return { rounds };
}
async function stPlayoffData(env, ev, poStage, tables, now, lastFT) { // playoff winners + next-round pairings for the stage poStage. Returns { skip } (fail closed, no seal — the next tick retries) or { winners: [{ name, suf }], next: [{ home, away }], nextKey, champion }.
  const j = await fmArgLeague(env);
  if (!j) return { skip: "playoff leagues fetch failed" };
  const { rounds } = stPlayoffParseLeague(j);
  const doneIds = new Set((ev || []).filter((e) => e.st === "post" && stPlayoffKey(e.stage) === poStage && e.id).map((e) => String(e.id).replace(/^fm/, "")));
  const idx = rounds.findIndex((r) => r.matchups.some((m) => m.matchId && doneIds.has(String(m.matchId))));
  if (idx < 0) return { skip: "playoff round not found in leagues feed" };
  const round = rounds[idx];
  if (!round.matchups.length) return { skip: "playoff round has no matchups" };
  if (!round.matchups.every((m) => m.finished && m.winnerId != null)) return { skip: "playoff winners incomplete" };
  const winners = [];
  for (const m of round.matchups) { // winner name from the matchup's team ids (homeId/awayId); every winner must resolve to exactly one zone's table rows, or the list would be wrong (fail closed)
    const winName = String(m.winnerId) === String(m.homeId) ? m.home : String(m.winnerId) === String(m.awayId) ? m.away : null;
    if (!winName) return { skip: "playoff winner id unmatched" };
    const k = stZoneKey(winName);
    const hits = (tables || []).filter((tb) => (tb.rows || []).some((r) => stZoneKey(r.t) === k));
    if (hits.length !== 1) return { skip: "playoff zone unmatched" };
    winners.push({ name: winName, suf: hits[0].suf });
  }
  const nextKey = ST_PLAYOFF_NEXT[poStage] || null;
  const nextRound = nextKey ? rounds[idx + 1] : null;
  const next = nextRound ? nextRound.matchups.map((m) => ({ home: m.home, away: m.away })) : [];
  const complete = next.length === round.matchups.length / 2;
  if (nextKey && !complete && now - lastFT < ST_PLAYOFF_PAIRINGS_WAIT_MS) return { skip: "playoff pairings pending" }; // a tie is not drawn yet and the stage is young — wait, retry next tick (no seal)
  return { winners, next: complete ? next : [], nextKey, champion: nextKey ? null : (winners[0] ? winners[0].name : null) };
}
async function standingsRun(env, dry = false, force = false) {
  const out = [], now = Date.now();
  if (!dry) { if (await env.STATE.get("stlock")) return [{ skip: "locked" }]; await env.STATE.put("stlock", "1", { expirationTtl: 120 }); } // serialize vs the daily 09:00 run (same pattern as table2Tick's t2lock)
  const d0 = new Date(now - 10 * 86400000), d1 = new Date(now + 86400000), range = `${ymd(d0)}-${ymd(d1)}`;
  for (const L of ESPN_LG.filter((x) => x.dom || x.k === "uefa.champions")) {
    if (env.TABLE_V2 === "true" && T2_COMPS.some((c) => c.lg === L.k)) continue; // table card v2 owns this competition
    const ev = await espnEvents(env, L.k, range, 3600);
    const g = force ? { ok: true, lastFT: now } : stRoundGate(ev, now);
    if (!g.ok) { out.push({ id: L.k, skip: g.skip }); continue; }
    const poStage = L.k === "arg.1" ? stPlayoffStage(ev, now) : ""; // playoff "round" (no round number) — see stPlayoffStage
    let poData = null; // playoff winners/pairings memo (one FotMob leagues fetch per tick, shared by both zones)
    const lastFTDay = ymd(new Date(g.lastFT));
    // One table per standings child (ARG has Group A + Group B; every other
    // league has a single child). The tsdb (Wikipedia) path is one table.
    let tables = [];
    if (L.src === "tsdb") { // full Algerian table from English Wikipedia's season article (Sports table module)
      const y0 = new Date(now).getUTCMonth() >= 6 ? new Date(now).getUTCFullYear() : new Date(now).getUTCFullYear() - 1;
      try {
        const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(`${y0}–${String(y0 + 1).slice(2)} Algerian Ligue Professionnelle 1`)}&prop=wikitext&format=json&redirects=1&formatversion=2`, EH)).json();
        const w = j.parse?.wikitext || "", i = w.indexOf("Sports table"); if (i < 0) { out.push({ id: L.k, skip: "no wiki table" }); continue; }
        const t = w.slice(i, i + 9000);
        const upd = Date.parse((t.match(/\|update\s*=\s*([^\n|<]+)/) || [])[1] || "");
        if (!force && !(upd >= Date.parse(lastFTDay.slice(0, 4) + "-" + lastFTDay.slice(4, 6) + "-" + lastFTDay.slice(6, 8)))) { out.push({ id: L.k, skip: "wiki not updated yet" }); continue; } // wiki not updated through the last finished match yet, retry later
        const order = ((t.match(/\|team_order\s*=\s*([^\n]+)/) || [])[1] || "").split(",").map((x) => x.trim()).filter(Boolean);
        const num = (k, c) => +((t.match(new RegExp(`\\|${k}_${c}\\s*=\\s*(\\d+)`)) || [])[1] || 0);
        const rows = order.map((c, r) => { const wn = num("win", c), dr = num("draw", c), ls = num("loss", c), gf = num("gf", c), ga = num("ga", c);
          const nm = ((t.match(new RegExp(`\\|name_${c}\\s*=\\s*\\[\\[([^\\]|]+)`)) || [])[1] || c).trim();
          return { t: nm, p: 3 * wn + dr, g: wn + dr + ls, d: gf - ga, r: r + 1, id: "", logo: "", W: wn, D: dr, L: ls, GF: gf, GA: ga, GD: gf - ga, PTS: 3 * wn + dr, note: "" }; }); // 2026-11-24 end-round: full rows (W/D/L/GF/GA) for the endpoint payload; ALG has no ESPN id/logo/note, and NO form source (form stays null, never invented)
        tables = [{ rows, zone: "", suf: "" }];
      } catch { out.push({ id: L.k, skip: "wiki fetch" }); continue; }
    } else {
      let j; try { j = await (await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${L.k}/standings`, EH)).json(); } catch { out.push({ id: L.k, skip: "standings fetch" }); continue; }
      const kids = j.children || [];
      tables = kids.map((ch, ci) => {
        const en = ch.standings?.entries || [];
        const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
        const rows = en.map((e) => ({ t: e.team?.displayName, p: st(e, "points"), g: st(e, "gamesPlayed"), d: st(e, "pointDifferential"), r: st(e, "rank"),
          id: String(e.team?.id || ""), logo: e.team?.logos?.[0]?.href || "", W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"), PTS: st(e, "points"), note: e.note?.description || "" })) // 2026-11-24 end-round: full rows for the endpoint payload (the thin {t,p,g,d,r} shape is kept for stTableSig + the caption)
          .sort((a, b) => (a.r || 99) - (b.r || 99) || b.p - a.p || b.d - a.d);
        const zn = (ch.name || "").match(/group\s+([A-F])/i)?.[1]?.toUpperCase() || "";
        return { rows, zone: kids.length > 1 ? (ST_ZONE_AR[zn] || zn) : "", suf: kids.length > 1 ? `:${ci}` : "" };
      });
    }
    let posted = false;
    for (const tb of tables) {
      const rows = tb.rows; if (!rows.length) continue;
      const { rnd, sig } = stTableSig(rows);
      const snapK = `st:snap:${L.k}${tb.suf}`;
      if (!force) { // settle: the table must be unchanged for 2h (absorbs ESPN lag + late updates)
        let snap = null; try { snap = await d1SnapGet(env, L.k, tb.suf, rnd); if (!snap) snap = JSON.parse((await env.STATE.get(snapK)) || "null"); } catch {}
        if (!snap || snap.sig !== sig || snap.rnd !== rnd) { if (!dry) { await d1RoundPutSafe(env, L.k, tb.suf, rnd, "snap", sig, now); await env.STATE.put(snapK, JSON.stringify({ rnd, sig, t: now }), { expirationTtl: 604800 }); } out.push({ id: L.k, skip: "table changed, settling" }); continue; }
        if (now - snap.t < ST_SETTLE_MS) { out.push({ id: L.k, skip: "settling" }); continue; }
      }
      const medal = (i) => ["🥇", "🥈", "🥉"][i] || `${i + 1}.`;
      const pts = (n) => (n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`);
      const lines = rows.map((r, i) => `${medal(i)} ${tr(r.t)} - ${pts(r.p)}`);
      const zt = tb.zone ? ` (المجموعة ${tb.zone})` : "";
      const rk = `st:round:${L.k}${tb.suf}:${rnd}`;
      const hasRk = !dry && (await d1RoundPosted(env, L.k, tb.suf, rnd)); // REBASE 26 Nov: PR #41 D1-first round check (was KV-only get); identical when D1 off (d1RoundPosted falls back to KV)
      const hasLegacy = !dry && (await env.STATE.get(`st:${L.k}:${lastFTDay}`));
      // 2026-11-24 migration: rounds posted by the old daily code (ARG-16,
      // ALG-10 on 24 Nov) carry the old date key st:<lg>:<lastFT-day> — seal
      // the new round key instead of re-posting.
      if (hasRk || hasLegacy) {
        if (hasLegacy && !hasRk) { await d1RoundPutSafe(env, L.k, tb.suf, rnd, "round"); await env.STATE.put(rk, "1", { expirationTtl: 2592000 }); } // REBASE 26 Nov: PR #41 D1 seal added (was KV-only); d1RoundPutSafe is a no-op when D1 off
        if (poStage) { // playoff round (REWORK 26 Nov): the QUALIFIED TEAMS + NEXT-ROUND PAIRINGS — the frozen table is never re-posted (big-channels verdict, Momo 10:23 CET). One post per stage per zone, deduped by the playoff stage key; fail-closed on any derivation failure.
          const pk = `st:round:${L.k}${tb.suf}:playoff-${poStage}`;
          if (!dry && (await env.STATE.get(pk))) { out.push({ id: L.k, skip: `already posted playoff ${poStage}` }); continue; }
          if (!poData) poData = await stPlayoffData(env, ev, poStage, tables, now, g.lastFT);
          if (poData.skip) { out.push({ id: L.k, skip: poData.skip }); continue; } // derivation failed (feed lag, incomplete winners/pairings, zone unmatched) — NO seal, the next tick retries
          const quals = poData.winners.filter((w) => w.suf === tb.suf).map((w) => w.name);
          if (!quals.length) { // this zone has no qualifiers (e.g. the final's champion is from the other zone) — terminal, seal so it does not retry forever
            if (!dry) await env.STATE.put(pk, "1", { expirationTtl: 2592000 });
            out.push({ id: L.k, skip: "no qualifiers in this zone" }); continue;
          }
          const nextKey = poData.nextKey;
          const head = nextKey ? `✅ المتأهلون إلى ${ST_PLAYOFF_AR[nextKey]} في ${L.ar}${zt}:` : `🏆 بطل ${L.ar}:`;
          const qLines = quals.map((n) => `• ${tr(n)}`);
          const pLines = poData.next.map((p) => `• ${tr(p.home)} × ${tr(p.away)}`);
          const pairBlock = pLines.length ? `\n\nمباريات ${ST_PLAYOFF_AR[nextKey]}:\n${pLines.join("\n")}` : ""; // no 📅 emoji: tagify strips calendar emojis (U+1F4C5/1F4C6/1F5D3) from every post
          const msg = await resolveCheap(`${head}\n${qLines.join("\n")}${pairBlock}\n\n#[[${L.ar}]] #ترتيب_الدوري ${TAIL}`, env);
          const n0 = out.length;
          await send2(env, "standings", msg, dry, out, ""); // TEXT-ONLY by design: the emerald end-round card renders "نهاية الجولة N" and has no stage label — no card is promised until the template accepts one
          if (out.length === n0) { out.push({ id: L.k, skip: "send2 refused (playoff qualified)" }); continue; } // refused (banned word / day cap) — the stage key is NOT sealed, so the next tick retries
          Object.assign(out[out.length - 1], { lg: L.k, playoff: poStage, round: rnd });
          if (!dry) await env.STATE.put(pk, "1", { expirationTtl: 2592000 });
          posted = true;
          continue;
        }
        out.push({ id: L.k, skip: hasLegacy && !hasRk ? "already posted (legacy key)" : `already posted round ${rnd}` }); continue;
      }
      const msg = await resolveCheap(`📊 ترتيب ${L.ar}${zt} بعد الجولة ${rnd}\n\n${lines.join("\n")}\n\n#[[${L.ar}]] #ترتيب_الدوري ${TAIL}`, env);
      // 2026-11-24 emerald end-round card: the table body is rendered by POST /render-table and
      // composited over the static emerald end-round base (emeraldEndroundCard). On ANY failure the
      // card fails LOUDLY (guardLog emerald_endround_fail + text-only post) — NEVER the legacy
      // kahwa_table card. Leagues with no ENDROUND_ZONES config (bra/sau/egy/…) keep the old
      // text-only + emerald_endround_blocked behaviour. The round key rk is still sealed below
      // (see the `if (!dry) await env.STATE.put(rk...)` after send2), so the round is not re-posted.
      if (EMERALD_ON(env)) {
        let image = "";
        if (!ENDROUND_ZONES[L.k]) { await guardLog(env, "emerald_endround_blocked", msg, [L.k, "round " + rnd]); }
        else {
          try {
            const erRows = rows.map((r) => ({ ...r, en: r.t })); // standingsRun rows carry the English name in `t`; the end-round helpers use `en`
            const ar = await endroundArNames(env, erRows);
            const form = await endroundForm(env, L.k, erRows);
            const crest = new Map(); for (const r of erRows) crest.set(r.en, await endroundCrest(env, L.k, r));
            image = await emeraldEndroundCard(env, { lg: L.k, lgAr: L.ar, zone: tb.zone, rnd, payload: endroundPayload(L.k, rnd, erRows, ar, form, crest, ENDROUND_ZONES[L.k]) });
            if (!dry) { image = await firstGoodImage([image]); if (!image) throw new Error("firstGoodImage-empty"); }
          } catch (e) { await guardLog(env, "emerald_endround_fail", msg, [L.k, "round " + rnd, String(e && e.message || e).slice(0, 80)]); image = ""; }
        }
        await send2(env, "standings", msg, dry, out, image);
      } else {
        const it = (await resolveCheap(rows.map((r, i) => `${i + 1}. ${tr(r.t)} - ${pts(r.p)}`).join("\n"), env)).split("\n");
        const IL = []; xl(IL, `${L.ar}${tb.zone ? ` - المجموعة ${tb.zone}` : ""} - الجولة ${rnd}`, 44, "FFFFFF", "north", 0, 208);
        const cols = it.length > 24 ? 3 : it.length > 10 ? 2 : 1, per = Math.ceil(it.length / cols), fs = Math.min(36, Math.floor(600 / per / 1.32));
        for (let c = 0; c < cols; c++) { const part = it.slice(c * per, (c + 1) * per).join("\n");
          xl(IL, part, cols === 3 ? 22 : cols > 1 ? Math.min(fs, 30) : fs, "FFFFFF", "north_east", cols === 3 ? 55 + c * 335 : cols > 1 ? 70 + c * 500 : 110, 290, `_left_line_spacing_${cols === 3 ? 4 : cols > 1 ? Math.round(fs * 0.25) : -2}`); }
        await send2(env, "standings", msg, dry, out, await xurlBig("table", IL));
      }
      if (!dry) { await d1RoundPutSafe(env, L.k, tb.suf, rnd, "round"); await env.STATE.put(rk, "1", { expirationTtl: 2592000 }); }
      posted = true;
    }
    if (posted && !EMERALD_ON(env)) { try { await scorersCard(env, L, dry, out); } catch {} } // 2026-11-24: the scorers card rides a legacy base (kahwa_br/scorers2_base) — blocked with the standings card in emerald mode
    if (dry && force && posted) return out;
  }
  return out;
}

async function scorersRun(env, dry = false) {
  const out = [], d = new Date(), season = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, wk = "sc:" + ymd(d);
  if (!dry && (await env.STATE.get(wk))) return out;
  const blocks = [], lead = [];
  for (const L of ESPN_LG.filter((x) => x.dom && !x.src)) {
    try {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/statistics`, EH)).json();
      const cat = (j.stats || []).find((c) => c.name === "goalsLeaders");
      const top = (cat?.leaders || []).slice(0, 5); if (!top.length) continue;
      const rows = top.filter((l) => l.athlete?.displayName).map((l, i) => `${i + 1}. ${pl(l.athlete.displayName, l.athlete.team?.displayName || "")}: ${goalsAr(Math.round(l.value))}`);
      if (rows.length) { blocks.push(`🏆 ${L.ar}\n${rows.join("\n")}`); lead.push(`${L.ar.replace("الدوري ", "")}: ${rows[0].replace(/^1\.\s*/, "")}`); }
    } catch {}
  }
  if (!blocks.length) return out;
  const msg = await resolveCheap(`⚽ ترتيب الهدافين هذا الأسبوع\n\n${blocks.join("\n\n")}\n\n#ترتيب_الهدافين ${TAIL}`, env);
  const IL = []; xl(IL, "متصدرو الهدافين في الدوريات الكبرى", 42, "FFFFFF", "north", 0, 215); xl(IL, await resolveCheap(lead.join("\n"), env), 42, "FFFFFF", "north_east", 100, 330, "_left_line_spacing_40");
  await send2(env, "scorers", msg, dry, out, await xurlBig("scorers", IL));
  if (!dry) await env.STATE.put(wk, "1", { expirationTtl: 604800 });
  return out;
}

const wclean = (s) => s.replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, "").replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1").replace(/'''?/g, "").replace(/\s+/g, " ").trim();
async function onThisDayRun(env, dry = false) {
  const out = [], d = new Date(), dk = "otd:" + ymd(d);
  if (!dry && env.OTD_CARD !== "true") return out; // user 2026-10-27 19:04: on-this-day only as a video with the event's photo (built elsewhere)
  if (!dry && (await env.STATE.get(dk))) return out;
  const day = d.getUTCDate(), mon = d.getUTCMonth(), title = `${day}_${MON_WIKI[mon]}`;
  let wt = ""; try { wt = (await (await fetch(`https://ar.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=wikitext&format=json&formatversion=2`, EH)).json()).parse?.wikitext || ""; } catch {}
  if (!wt) return out;
  const cands = []; let sec = "", year = "";
  for (const line of wt.split("\n")) {
    const h = line.match(/^==\s*([^=]+?)\s*==\s*$/); if (h) { sec = h[1]; continue; }
    if (!/^(أحداث|مواليد)$/.test(sec) || !line.startsWith("*")) continue;
    const y = line.match(/^\*\s*\[\[(\d{3,4})\]\]/); if (y) year = y[1]; else if (!line.startsWith("**")) continue;
    if (!/كرة القدم|كرة قدم|كأس العالم|فيفا|كأس الأمم|دوري أبطال/.test(line)) continue;
    const link = (line.replace(/^\*+\s*(\[\[\d{3,4}\]\])?\s*[-–]?\s*/, "").match(/\[\[([^|\]]+)/) || [])[1];
    const text = wclean(line.replace(/^\*+\s*(\[\[\d{3,4}\]\])?\s*[-–]?\s*/, ""));
    if (link && year) cands.push({ sec, year, link, text });
  }
  if (!cands.length) return out;
  let views = {};
  try {
    const j = await (await fetch(`https://ar.wikipedia.org/w/api.php?action=query&prop=pageviews&pvipdays=30&format=json&formatversion=2&redirects=1&titles=${encodeURIComponent(cands.slice(0, 50).map((c) => c.link).join("|"))}`, EH)).json();
    const red = {}; (j.query?.redirects || []).forEach((r) => (red[r.from] = r.to)); (j.query?.normalized || []).forEach((r) => (red[r.from] = r.to));
    const pv = {}; (j.query?.pages || []).forEach((p) => (pv[p.title] = Object.values(p.pageviews || {}).reduce((a, b) => a + (b || 0), 0)));
    cands.forEach((c) => { const t = red[red[c.link] || c.link] || red[c.link] || c.link; views[c.link] = pv[t] || 0; });
  } catch {}
  const best = cands.sort((a, b) => (views[b.link] || 0) + (b.sec === "أحداث" ? 3000 : 0) - (views[a.link] || 0) - (a.sec === "أحداث" ? 3000 : 0))[0];
  if ((views[best.link] || 0) < 1500 && best.sec !== "أحداث") return out;
  const date = `${day} ${MON_DZ[mon]} ${best.year}`;
  const msg = best.sec === "أحداث"
    ? `📅 في مثل هذا اليوم ${date}\n\n${best.text}\n\n#في_مثل_هذا_اليوم ${TAIL}`
    : `🎂 في مثل هذا اليوم ${date} وُلد ${best.text.replace(/^([^،,]+)[،,]\s*/, "$1، ")}\n\n#في_مثل_هذا_اليوم ${TAIL}`;
  const IL = []; xl(IL, date, 72, "FFD400", "north", 0, 300);
  const body = best.sec === "أحداث" ? best.text : `وُلد ${best.text}`;
  xl(IL, body.length > 160 ? body.slice(0, 157) + "..." : body, 54, "FFFFFF", "north", 0, 470, "_center", ",w_860,c_fit");
  await send2(env, "otd", msg, dry, out, await xurlBig("otd", IL));
  if (!dry) await env.STATE.put(dk, "1", { expirationTtl: 172800 });
  return out;
}

function f_isRepost(p) { return !p || p.author?.handle === undefined; }

// ===== Table card v2 (2026-10-27, DRY-RUN build, OFF unless env TABLE_V2 === "true") =====
// TV-style standings card: Pillow-made static bases (work/table-v2/make_bases.py -> Cloudinary kahwa_br/t2_<key>) + per-cell Cloudinary
// overlays (rank, crest, Arabic name, P W D L GF GA GD, points on the baked yellow pill, zone bars/labels/separators, round number, date).
// Long layer lists are chained through PNG intermediates (unsigned preset kahwa_br) so text never degrades; the final card is uploaded
// once more so the story (1080x1920) can reuse it as an overlay.
// Timing rules (see work/table-v2/REPORT.md): round end = last match day of the round finished (no match of the competition on the next
// Algiers day) -> post ~10-20 min after the final whistle once ESPN standings reflect the day's games; leagues may add ONE provisional table
// after a heavy match day (>=4 games) when the round continues (TABLE_MIDROUND); rearranged match / deduction / data correction -> one
// "updated" card (cooldown 12 h, signature must differ from every card already posted, change must be seen on 2 checks);
// a correction within 8 h of our post is captioned as a correction (published posts cannot be deleted by our publishers).
const T2_COMPS = [
  { lg: "uefa.champions", key: "ucl", ar: "دوري أبطال أوروبا", uefa: 1, logo: 2 },
  { lg: "eng.1", key: "eng", ar: "الدوري الإنجليزي الممتاز", logo: 23 }, { lg: "esp.1", key: "esp", ar: "الدوري الإسباني", logo: 15 },
  { lg: "ita.1", key: "ita", ar: "الدوري الإيطالي", logo: 12 }, { lg: "ger.1", key: "ger", ar: "الدوري الألماني", logo: 10 },
  { lg: "fra.1", key: "fra", ar: "الدوري الفرنسي", logo: 9 },
  { lg: "uefa.europa", key: "uel", ar: "الدوري الأوروبي", uefa: 1, logo: 2310 }, { lg: "uefa.europa.conf", key: "uecl", ar: "دوري المؤتمر الأوروبي", uefa: 1, logo: 20296 },
];
// layout (must match work/table-v2/table_layout.py + the uploaded bases)
const T2_LAY = {
  d: { num: 22, name: 22, rank: 20, crest: 25, cols: { P: 600, W: 546, D: 492, L: 438, GF: 376, GA: 322, GD: 262, PTS: 150 }, rank_x: 1006, crest_x: 964, name_r: 940, name_l: 640, lab: 16 },
  r: { num: 29, name: 29, rank: 27, crest: 37, cols: { P: 614, W: 552, D: 490, L: 428, GF: 360, GA: 298, GD: 230, PTS: 144 }, rank_x: 1000, crest_x: 950, name_r: 914, name_l: 654, lab: 18 },
  rf: { num: 27, name: 28, rank: 27, crest: 36, cols: { P: 682, W: 626, D: 570, L: 514, GF: 452, GA: 398, GD: 340, PTS: 262 }, rank_x: 1004, crest_x: 958, name_r: 930, name_l: 710, lab: 18, form_x: 152, dot: 22, dot_gap: 5 },
  rows_y0: 264, rows_y1: 1280, strip_x: 58, strip: [42, 74], zbar: [1032, 1038], num_r: { ucl: 375, uel: 375, uecl: 375, eng: 375, esp: 375, ita: 375, ger: 375, fra: 375 },
};
// zones: ESPN standings note.description -> Arabic label + colour (the competition's real rules come from ESPN's notes each season)
const T2_ZONES = [
  [/^qualifies for round of 16/i, "r16", "تأهل مباشر لثمن النهائي", "22D39B"], [/knockout phase playoffs/i, "po", "الملحق", "4FB3FF"],
  [/^eliminated/i, "out", "الإقصاء", "FF5A6E"], [/^champions league qualifying/i, "uclq", "تصفيات دوري الأبطال", "8BE8C6"],
  [/^champions league/i, "ucl", "دوري أبطال أوروبا", "22D39B"], [/^europa league qualifying/i, "uelq", "تصفيات الدوري الأوروبي", "FFC27A"],
  [/^europa league/i, "uel", "الدوري الأوروبي", "FF9F43"], [/conference league qualifying/i, "ueclq", "تصفيات دوري المؤتمر", "8FD0FF"],
  [/conference league/i, "uecl", "دوري المؤتمر", "4FB3FF"], [/relegation play/i, "rpo", "ملحق الهبوط", "FF8A9A"], [/^relegat/i, "rel", "الهبوط", "FF4D5E"], // ESPN writes "Relegation" or "Relegated"
];
// verified Arabic names for clubs outside the main dictionary (ESPN team id -> name). Source: work/table-v2/names_table.json (checked 2026-10-27)
const T2_NAMES = { "4411": "لاسك لينتس", "21922": "صباح", "142": "فاينورد", "887": "أيك أثينا", "510": "فايكنغ", "521": "سلوفان براتيسلافا", "622": "فرينتسفاروش", "617": "أومونيا نيقوسيا", "433": "سبارتا براغ", "490": "ليفسكي صوفيا", "3746": "شتورم غراتس", "147": "نيميخن", "2790": "ريد بول سالزبورغ", "441": "أندرلخت", "1010": "أوفي كريت", "11505": "ياغيلونيا بياليستوك", "21615": "توريينسي", "3362": "تسيليه", "987": "ليليستروم", "2990": "ليخ بوزنان", "11706": "فيكتوريا بلزن", "20024": "أرارات أرمينيا", "443": "باناثينايكوس", "7672": "لوغانو", "620": "بران", "997": "طرابزون سبور", "152": "تفينتي", "936": "سانت ترويدن", "489": "هايدوك سبليت", "909": "كوبنهاغن", "8089": "يونيفرسيتاتيا كرايوفا", "20301": "ميالبي", "139": "أياكس", "20710": "بوراتس بانيا لوكا", "2994": "براغا", "3611": "خنت", "3101": "نوردشيلاند", "21943": "إغناتيا", "19246": "ريغا", "2290": "النجم الأحمر", "10834": "سسكا صوفيا", "7922": "يابلونيتس", "572": "ميتيلاند", "7853": "أرهوس", "262": "هارتس", "20025": "إيبيريا", "2528": "كايرات ألماتي", "3024": "تون", "17856": "لينكولن ريد إمبس", "8169": "كوبس كوبيو", "20703": "إنتر إسكالديس", "20028": "جالغيريس كاوناس", "90": "ديبورتيفو لا كورونيا", "99": "ملقة", "10388": "إلفرسبيرغ", "127": "هامبورغ", "3307": "بادربورن", "133": "شالكه" };
// ESPN ids whose 500-dark crest exists and differs (white/dark-bg versions: Juventus, Tottenham, Forest...), checked 2026-10-27. Others keep the default crest (500-dark 404s for some ids).
const T2_DARK = new Set(["103", "104", "105", "107", "110", "111", "112", "113", "11420", "118", "122", "124", "125", "126", "127", "131", "133", "137", "1538", "167", "169", "172", "2250", "2502", "268", "273", "2994", "3024", "3101", "331", "357", "361", "364", "367", "368", "3841", "393", "3997", "443", "489", "493", "510", "521", "572", "6997", "7911", "7922", "85", "87", "887", "89", "94", "97", "997"]);
const T2_CLD = "https://res.cloudinary.com/l7scqr2u/image/upload";
const t2b64 = (u) => btoa(u).replace(/\+/g, "-").replace(/\//g, "_");
const t2ymdDZ = (ms) => new Date(ms + 3600000).toISOString().slice(0, 10).replace(/-/g, ""); // Algiers calendar day (UTC+1, no DST)
const t2pts = (n) => (n === 1 ? "نقطة واحدة" : n === 2 ? "نقطتان" : n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`);
const t2hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(36); };

// ---- FotMob fallback for the dead ESPN scoreboard (2026-11-16) ----
// Live-proven 2026-11-16 ~00:58 CET: site.api.espn.com/.../scoreboard returns nothing usable from the
// Worker (?job=fixtures -> [] while ESPN lists matches), while standings + statistics endpoints work.
// FotMob /api/data/matches?date=YYYYMMDD is free + keyless, already proven live via fotmobReferee.
// The day bundle is fetched ONCE per date and shared by all leagues (fmday:<ymd>, 15 min) so the
// fallback costs ~2 fetches per tick, not one per league (50-subrequest budget).
// League names VERIFIED live from FotMob 2026-11-15/16/21/25/26/27, except caf.champions, caf.nations,
// afc.asian.cup, fifa.worldq.caf (no matches in the sampled windows — fail-closed if a name is wrong).
// FotMob splits group comps per group ("... Grp. E") and same-named leagues per country, so match by
// prefix + ccode; "caf.nations" must NOT match the "... Qualification" leagues (exclude, 3rd element).
const FM_LG = {
  "eng.1": ["Premier League", "ENG"], "esp.1": ["LaLiga", "ESP"], "ita.1": ["Serie A", "ITA"],
  "ger.1": ["Bundesliga", "GER"], "fra.1": ["Ligue 1", "FRA"],
  "sau.1": ["Saudi Pro League", "KSA"],
  "arg.1": ["Liga Profesional", "ARG"],
  "egy.1": ["Premier League", "EGY"], // 2026-11-20 (Egypt guard): bare name — ccode is the ONLY discriminator (ENG/UKR/EGY share it)
  "uefa.champions": ["Champions League", "INT"], "uefa.europa": ["Europa League", "INT"],
  "uefa.europa.conf": ["Conference League", "INT"],
  "uefa.nations": ["UEFA Nations League", "INT"],
  "caf.nations_qual": ["Africa Cup of Nations Qualification", "INT"],
  "caf.nations": ["Africa Cup of Nations", "INT", "Africa Cup of Nations Qualification"],
  "caf.champions": ["CAF Champions League", "INT"], "caf.confed": ["CAF Confed Cup", "INT"],
  "afc.champions": ["AFC Champions League Elite", "INT"],
  "afc.asian.cup": ["AFC Asian Cup", "INT"], "fifa.worldq.caf": ["World Cup Qualification CAF", "INT"],
  "eng.fa": ["FA Cup", "ENG"], "eng.league_cup": ["EFL Cup", "ENG"], "esp.copa_del_rey": ["Copa del Rey", "ESP"],
  "ita.coppa_italia": ["Coppa Italia", "ITA"], "ger.dfb_pokal": ["DFB Pokal", "GER"],
  "fra.coupe_de_france": ["Coupe de France", "FRA"], "egy.cup": ["Cup", "EGY"], // 2026-11-20 (Egypt guard): bare "Cup" — ccode is the ONLY discriminator (EGY/CHN share it); League Cup ("League Cup Grp. A") stays OUT (no gate, v2)
  "fifa.world": ["World Cup", "INT"], // Coupe de France + World Cup names unverified live (no matches in sampled windows); fail-closed if wrong
};
function fmNameOk(n, p) { // strict: exact, " Grp. X", " - ..." qualifier, or " A/B/C/D Grp. N" — NOT "Premier League U18" / "Serie A Femminile"
  if (n === p) return true;
  if (!n.startsWith(p)) return false;
  const r = n.slice(p.length);
  return r.startsWith(" Grp") || r.startsWith(" -") || /^ [A-D] Grp\./.test(r) || r.startsWith(" East") || r.startsWith(" West"); // 2026-11-24 (AFC CL Elite): FotMob splits it into "… Elite East" / "… Elite West" leagues
}
function fmMatchLeagues(j, lg) { // FotMob leagues of one day bundle that belong to ESPN lg
  const m = FM_LG[lg]; if (!m) return [];
  return (j?.leagues || []).filter((L) => L.ccode === m[1] && fmNameOk(L.name || "", m[0]) && !(m[2] && (L.name || "").startsWith(m[2]))).flatMap((L) => L.matches || []);
}
async function fmDayBundle(env, ymd) { // FotMob day bundle — 2026-11-17: NO CROSS-TICK CACHE. The 900s DO cache served a pre-match bundle (all finished:false) 12h after the games ended, which starved t2Day of done matches and blocked every standings post. The per-invocation memo lives in fmBundleCached (env.__fmBundle, dies with the tick) — callers MUST use fmBundleCached, never fmDayBundle directly, or the same 2 day-bundles are fetched ~8x per tick (2026-11-25 subrequest-budget fix). Always fetch fresh across ticks; FotMob is fast and this is only a few calls per tick.
  let j = null;
  try { const r = await fetch(`https://www.fotmob.com/api/data/matches?date=${ymd}`, FMUA); if (r.ok) j = await r.json(); } catch {}
  return j;
}
async function fmStartedSet(env, days) { // -> Set of "homeKey|awayKey" (both orientations) for matches FotMob says are started and not finished. 2026-11-17 v86 (Niger-Morocco KO 6 min late): ESPN's status flip lags ~3-5 min behind the whistle, so kickoffTick's rescue only fires late; FotMob's day bundle carries status.started which flips with the live clock (~1 min). Used as a SECOND KO detector in kickoffTick — an ESPN-"pre" match whose FotMob twin is started counts as "in". Fail-closed: an empty/stale bundle changes nothing (ESPN still detects it, just later).
  const out = new Set();
  try {
    for (const d of days) {
      const j = await fmBundleCached(env, d); if (!j) continue;
      for (const lg of (j.leagues || [])) for (const m of (lg.matches || [])) {
        const st = m.status || {};
        if (!st.started || st.finished) continue;
        const hk = teamKey(m.home?.name || "").k, ak = teamKey(m.away?.name || "").k;
        if (hk && ak) { out.add(hk + "|" + ak); out.add(ak + "|" + hk); }
      }
    }
  } catch {}
  return out;
}
function fmLgKey(name, ccode) { // v90: FotMob league name -> bot lg key ("" = not covered). FotMob names carry group suffixes ("UEFA Nations League A Grp. 4", "Africa Cup of Nations Qualification Grp. A") so match by distinctive substring, most specific first. 2026-11-20 (Tier B bypass + Egypt guard): bare names are SHARED across countries — "Premier League" is ENG/UKR/EGY/RUS/WAL/AZE/ARM/SIN/TAN on the same day, "Ligue 1" is FRA/ALG, "Cup" is EGY/CHN — so bare-name branches are ccode-gated (ccode undefined = legacy callers/tests: keep the old behaviour).
  const n = nmBase(name || ""); // 2026-11-22: diacritic-insensitive — FotMob's Brazil league is "Série A" (accented) and the old raw-string tests missed it entirely; nmBase lowercases + strips accents, the /i regexes below still match
  if (/Africa Cup of Nations Qualification/i.test(n)) return "caf.nations_qual";
  if (/Africa Cup of Nations/i.test(n)) return "caf.nations";
  if (/UEFA Nations League/i.test(n)) return "uefa.nations";
  // 2026-11-18 v95 (French Guiana incident): CONCACAF Nations League was NOT covered —
  // fmLgKey returned "" so the FotMob-first path skipped these matches entirely (goals came
  // via the slow feed, and no competition line was set). Gold Cup + Champions Cup added too.
  if (/CONCACAF Nations League/i.test(n)) return "concacaf.nations";
  if (/CONCACAF Gold Cup/i.test(n)) return "concacaf.gold";
  if (/CONCACAF Champions Cup/i.test(n)) return "concacaf.champions";
  if (/AFC Champions League Elite/i.test(n)) return "afc.champions"; // 2026-11-24 (AFC CL Elite): FotMob names it "AFC Champions League Elite East/West" (ccode INT, verified live 24 Nov) — substring match catches both splits; "Two" and Women's never contain "Elite"
  if (/UEFA Champions League/i.test(n)) return "uefa.champions";
  // 2026-11-26 (sports audit, missing Brugge FT — Club Brugge 0-3 Liverpool, no FT card): FotMob's day bundle names the UCL league BARE "Champions League" (ccode INT, primaryId 42 — verified in the live 20261125 bundle), NOT "UEFA Champions League". fmLgKey returned "" for it, so fmLiveRecs + fmFinishedRecs were BLIND to every UCL match: the finished-recs safety net (the designed FT recovery for matches with no other source) never fired, and the FT branch ran only for matches seeded into mcday by a posted lineup (mcWrite's only caller is lineupRun). One skipped/failed lineup = one missing FT, with no recovery. Anchored at the start + ccode-gated on INT (the FM_LG reverse map already lists ["Champions League", "INT"] for uefa.champions), so "AFC Champions League Two" (starts with AFC) and any domestic "Champions League" (ccode != INT) still return "".
  if (/^Champions League/i.test(n) && ccode === "INT") return "uefa.champions";
  if (/UEFA Europa League/i.test(n) && !/Conference/i.test(n)) return "uefa.europa";
  // bare bundle names (26 Nov 2026: the live bundle lists "Europa League" and
  // "Conference League" without the UEFA prefix — the same class as the UCL bug
  // that blinded fmLiveRecs/fmFinishedRecs; found by the mapping-health check)
  if (/^Europa League$/i.test(n) && ccode === "INT") return "uefa.europa";
  if (/Conference League/i.test(n) && ccode === "INT") return "uefa.europa.conf";
  if (/CAF Champions League/i.test(n)) return "caf.champions";
  if (/CAF Confederation Cup/i.test(n)) return "caf.confed";
  if (/FIFA World Cup Qualification/i.test(n)) return "fifa.worldq";
  // 2026-11-20 (Egypt guard): FotMob's Egypt league is named bare "Premier League" (ccode EGY)
  // and its cup bare "Cup" — both MUST be caught before the eng.1 line, or round 9 (Mon 23 Nov)
  // posts as EPL. Never key on the numeric league id (season-specific: 901925 -> 923880 -> 1000001827).
  if (/^Premier League$/i.test(n) && ccode === "EGY") return "egy.1";
  if (/^Cup$/i.test(n) && ccode === "EGY") return "egy.cup";
  if (/^English Premier League$/i.test(n)) return "eng.1";
  if (/^Premier League$/i.test(n) && (ccode === undefined || ccode === "ENG")) return "eng.1"; // any other ccode (UKR/RUS/...) -> "" (not EPL)
  if (/^Spanish La Liga$/i.test(n) || /^La Liga$/i.test(n) || /^LaLiga$/i.test(n)) return "esp.1"; // 2026-11-22: FotMob's day bundle names it "LaLiga" (no space, verified live 22 Nov) — the old /^La Liga$/ missed it, so every LaLiga FT verify returned U1-no-match and the feed FT could never post
  if (/^Serie A$/i.test(n) && ccode === "BRA") return "bra.1"; // 2026-11-22: FotMob's Brazil league is "Série A" (ccode BRA, verified live 22 Nov) — fmLgKey had NO Brazil branch at all, so every Brazil FT verify returned U1-no-match; must sit BEFORE the ita.1 line (same bare name, different country)
  if (/^Italian Serie A$/i.test(n) || /^Serie A$/i.test(n)) return "ita.1";
  if (/^German Bundesliga$/i.test(n) || /^Bundesliga$/i.test(n)) return "ger.1";
  if (/^Ligue 1$/i.test(n) && ccode === "ALG") return "alg"; // 2026-11-20 (Tier B): FotMob's Algerian league is bare "Ligue 1" (ccode ALG) — must be caught before the French rule or it posts as French Ligue 1
  if (/^French Ligue 1$/i.test(n)) return "fra.1";
  if (/^Ligue 1$/i.test(n) && (ccode === undefined || ccode === "FRA")) return "fra.1"; // 2026-11-20: same trap — FotMob's Algeria league is ALSO "Ligue 1" (ccode ALG, id 516); without the gate the 23 Nov JSK–MCA Clasico would post as French Ligue 1 (isAlgDomestic only keys on the algeria actor, and must-cover carries "mustcover")
  if (/^Saudi Pro League$/i.test(n)) return "sau.1";
  if (/Liga Profesional/i.test(n)) return "arg.1"; // substring: FotMob names carry round suffixes ("Liga Profesional - Clausura - 8th Finals"); "Primera División" is Chile — never match it
  return "";
}
async function fmLiveRecs(env, days) { // v90 RADICAL (Momo 22:35 CET: "شوف حل جذري… الامر مصيري جدا" — goals must be FAST, beat the other pages): FotMob-first goal detection for ALL live matches in covered leagues, as synthetic must-cover records. Until now mustCoverTick only covered matches that had a lineup (mcWrite) — the Niger-Morocco goal, Ødegaard 84', Forbs 70' etc. were invisible to it, and the Bluesky-actor feed lags the source ~3 min + the tick. FotMob's matchDetails updates with the live clock (~1 min), so goals post via mustCover ~1 min after FotMob sees them. Ongoing matches only (FTs stay on the feed + mcDay must-cover, which already works). Capped at 12 live matches to bound matchDetails fetches per tick. Fail-closed: an empty/unreachable bundle returns [] and mustCoverTick behaves exactly as before.
  const out = [];
  for (const d of days) {
    let j = null;
    try { j = await fmBundleCached(env, d); } catch {}
    if (!j) continue;
    for (const lg of (j.leagues || [])) {
      const key = fmLgKey(lg.name || "", lg.ccode); // 2026-11-20 (Egypt guard): pass ccode — bare names are shared across countries ("Premier League" ENG/UKR/EGY, "Ligue 1" FRA/ALG, "Cup" EGY/CHN)
      if (!key) continue;
      for (const m of (lg.matches || [])) {
        const st = m.status || {};
        if (!st.started || st.finished || !st.ongoing) continue;
        const fmId = String(m.id || "");
        if (!fmId) continue;
        const home = m.home?.name || "", away = m.away?.name || "";
        if (!home || !away) continue;
        // 2026-11-18 v95: lgAr was "" — the FotMob-first record carried NO competition name, so
        // mustCover goal/FT posts from this path had no 🏆 line (French Guiana incident).
        // Derive it from the lg key via LG_EN + leagueAr (CONCACAF Nations League -> دوري أمم الكونكاكاف).
        out.push({ day: d, espnId: "fm" + fmId, fmId, home, away, lg: key, lgAr: leagueAr(LG_EN[key] || ""), ko: st.utcTime || "" });
        if (out.length >= 12) return out;
      }
    }
  }
  return out;
}
// 2026-11-21 (Egypt wiring): FotMob-only leagues whose FTs have NO other source —
// no feed actor posts them, and lineupRun excludes src leagues so mcDay has no
// records. 2026-11-23 (sports audit, Atalanta–Inter 4-4): the Egypt-only filter
// left EVERY other league's FT dependent on a lineup having posted (mcDay) —
// Atalanta–Inter had no lineup, so its FT never posted AND the missed-goal
// sweep (which lives inside the FT branch) never ran, losing Sučić's 76'
// penalty. The filter is lifted: fmFinishedRecs now covers every league with
// a FotMob key, mirroring fmLiveRecs. Dedupe is unchanged — the canonical
// ev:ft:fm<id> claim (shared with the feed path) + the mcft: marker — and
// matches whose FT is already posted are skipped below so the 6/tick cap is
// spent on matches that still need one. FM_FT_ONLY is kept (exported) as the
// record of the Egypt wiring only.
const FM_FT_ONLY = ["egy.1", "egy.cup"];
async function fmFinishedRecs(env, days) { // -> synthetic must-cover records for FINISHED matches in ALL covered leagues (same shape as fmLiveRecs). Capped at 6/tick; KO within the last 5h only (a stale FT never posts — the feed's stale rule is 4.5h); the FT branch re-checks det.header.status.finished, so a stale bundle entry costs one fmDetails call and is skipped. Matches whose FT is already posted (mcft: marker) are skipped so the cap is spent on matches that still need one; a match whose FT the feed posted is NOT skipped here — the FT branch still runs its missed-goal sweep for it. Fail-closed: an empty/unreachable bundle returns [] and mustCoverTick behaves exactly as before.
  const cands = [], now = Date.now();
  for (const d of days) {
    let j = null;
    try { j = await fmBundleCached(env, d); } catch {}
    if (!j) continue;
    for (const lg of (j.leagues || [])) {
      const key = fmLgKey(lg.name || "", lg.ccode);
      if (!key) continue;
      for (const m of (lg.matches || [])) {
        const st = m.status || {};
        if (!st.finished || st.cancelled) continue;
        const koMs = Date.parse(st.utcTime || "");
        if (Number.isNaN(koMs) || now - koMs > 5 * 3600000) continue;
        const fmId = String(m.id || "");
        if (!fmId) continue;
        const home = m.home?.name || "", away = m.away?.name || "";
        if (!home || !away) continue;
        cands.push({ day: d, espnId: "fm" + fmId, fmId, home, away, lg: key, lgAr: leagueAr(LG_EN[key] || ""), ko: st.utcTime || "" });
      }
    }
  }
  // 2026-11-23: only the mcft: marker filters here. A match whose FT the
  // feed already posted (ev:ft:fm<id> claim) is deliberately NOT filtered:
  // the FT branch still has to run for it, because the missed-goal sweep
  // lives inside that branch — the feed can post an FT while missing a
  // goal, and the sweep is the only recovery. The FT branch itself skips
  // the FT post when the feed claim is held (and marks mcft:), so the
  // match costs one slot for one tick and is filtered from then on.
  // 2026-11-26 (sports audit, missing Brugge FT): on a 6-simultaneous-FT night the cap-6 slot order
  // is bundle order, so a match whose FT is still UNPOSTED can be crowded out by feed-posted
  // (sweep-only) matches. Order unposted FTs first, feed-posted last — the sweep-only matches
  // still get a slot when one is free, but never ahead of a match that still needs its FT card.
  if (env.STATE && env.STATE.prefetch) { try { await env.STATE.prefetch(cands.flatMap((r) => [`mcft:${r.fmId}`, `ev:ft:fm${r.fmId}`])); } catch {} }
  const need = [], sweep = [];
  for (const r of cands) {
    try { if (await env.STATE.get(`mcft:${r.fmId}`)) continue; } catch {}
    let feed = false;
    try { feed = !!(await env.STATE.get(`ev:ft:fm${r.fmId}`)); } catch {}
    (feed ? sweep : need).push(r);
  }
  return [...need, ...sweep].slice(0, 6);
}
const fmDays = (dates) => { if (!dates.includes("-")) return [dates]; const [a, b] = dates.split("-"), out = [];
  for (let t = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)); t <= Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10).replace(/-/g, "")); return out; };
async function fotmobDay(env, lg, ymd) { // -> t2Day-shaped events; [] when the league has none that day; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = [];
  for (const d of [ymd, ymdShift(ymd, -1)]) { // previous day too: a 23:00Z kickoff is the NEXT Algiers day
    const j = await fmBundleCached(env, d); if (!j) continue; loaded = true;
    for (const mt of fmMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || t2ymdDZ(ko) !== ymd || seen.has(mt.id)) continue; seen.add(mt.id);
      const done = !!st.finished || (ko && Date.now() - ko > 3 * 3600000); // 2026-11-17: FotMob's day bundle serves a STALE pre-match status to Cloudflare Workers (finished:false 12h after FT) — a kickoff >3h ago is done regardless of the bundle's status field
      out.push({ id: "fm" + mt.id, ko, st: done ? "post" : st.started ? "in" : "pre", done, name: st.reason?.long || "", teams: [], home: mt.home?.name || "", away: mt.away?.name || "" }); // home/away names: table2Tick stale check resolves them to ESPN ids (FotMob has no ESPN ids)
    }
  }
  return loaded ? out : null;
}
async function fotmobEvents(env, lg, dates) { // -> espnEvents-shaped events; [] when none; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = [];
  for (const d of fmDays(dates)) {
    const j = await fmBundleCached(env, d); if (!j) continue; loaded = true;
    for (const mt of fmMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || seen.has(mt.id)) continue; seen.add(mt.id);
      out.push({ id: "fm" + mt.id, date: new Date(ko).toISOString(), st: st.finished ? "post" : st.started ? "in" : "pre", home: mt.home?.name || "", away: mt.away?.name || "", stage: mt.tournamentStage || "" }); // 2026-11-26: stage rides along so koGatePass can tell a league playoff (knockout) tie from the regular season
    }
  }
  return loaded ? out : null;
}


// ---- TheSportsDB KO verifier (§5, 2026-11-16; runs ONLY on the FotMob-dead path) ----
// When FotMob is unreachable, ESPN is the sole source for the scoreboard — and ESPN has
// proven wrong KO times (Eritrea x Guinea: ESPN 17:00Z, true 16:00Z per CAF + FotMob).
// TheSportsDB v1, free public key 123, is the verifier: searchevents.php answered the
// exact case live from the VM (strTimestamp "2026-11-16T16:00:00", correct).
// Rules: crowdsourced -> verifier only, NEVER sole source; fail-closed (down / 429 /
// empty / no name match -> ESPN kept + koUnverified: true, never blocks a post).
// NEVER eventsday (free cap = 3 rows). 30 req/min free; verifier-only volume is a
// handful of calls/day. Key 123 is PUBLIC — hardcoded in the URL path, never in any
// secret store. strTimestamp has no TZ suffix — it is UTC (parse with an explicit "Z").
// NOTE: searchevents returns {"event": [...]} (singular key), eventsround returns
// {"events": [...]} — both shapes are accepted. A reverse-order query returns the
// OTHER leg (Guinea_vs_Eritrea -> the Nov 12 match), so dateEvent MUST equal the
// fixture date. The round bundle (eventsround.php?id=5520&r=4&s=2027, AFCON Qual) is
// the documented backup if searchevents proves flaky — NOT implemented here.
const TSDB_ALIAS = { // teamKey-normalised variant -> canonical key (both directions match)
  "ivory coast": "cote d ivoire", "cote divoire": "cote d ivoire",
  "dr congo": "congo dr", "democratic republic of congo": "congo dr", "congo democratic republic": "congo dr",
  "south korea": "korea republic", "korea": "korea republic", "republic of korea": "korea republic",
  "cabo verde": "cape verde", "united states of america": "united states", "usa": "united states",
};
const TSDB_QUERY = { // canonical key -> the spelling TheSportsDB itself uses in search (verified live:
  "cote d ivoire": "Ivory Coast", // "Cote_d_Ivoire_vs_Gambia" returns 0 rows; "Ivory_Coast_vs_Gambia" returns the match
  "congo dr": "DR Congo", "korea republic": "South Korea", "cape verde": "Cape Verde",
};
const tsdbKey = (s) => { const k = teamKey(s).k; return TSDB_ALIAS[k] || k; }; // espnIdFor-style: teamKey first, alias layer on top
const tsdbQueryName = (s) => TSDB_QUERY[tsdbKey(s)] || s;
function tsdbParseKo(e) { // -> KO ms (UTC) or 0; strTimestamp "2026-11-16T16:00:00" has no suffix — it IS UTC
  const ts = String(e.strTimestamp || "").trim();
  if (ts) { const ms = Date.parse(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(ts) ? ts : ts + "Z"); if (ms) return ms; }
  const d = String(e.dateEvent || "").trim(), t = String(e.strTime || "00:00:00").slice(0, 8);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { const ms = Date.parse(`${d}T${t}Z`); if (ms) return ms; }
  return 0;
}
function tsdbMatchEvent(list, home, away, date) { // the entry whose dateEvent == fixture date and both names match (either order)
  const hk = tsdbKey(home), ak = tsdbKey(away);
  for (const e of list || []) {
    if (String(e.dateEvent || "") !== date) continue;
    const eh = tsdbKey(e.strHomeTeam || ""), ea = tsdbKey(e.strAwayTeam || "");
    if ((eh === hk && ea === ak) || (eh === ak && ea === hk)) return e;
  }
  return null;
}
async function tsdbSearch(env, home, away, date) { // -> {ko, cached} or null; null = unverified, never throws
  const slug = `${tsdbKey(home).replace(/ /g, "_")}_vs_${tsdbKey(away).replace(/ /g, "_")}`;
  const ck = `tsdb:ev:${slug}:${date}`;
  try { const c = await env.STATE.get(ck, "json"); if (c && c.ko) return { ko: Date.parse(c.ko), cached: true }; } catch {}
  try { if (await env.STATE.get("tsdb:cool")) return null; } catch {} // 429 cooldown: stop calling TSDB for 60 s
  const q = (a, b) => `${tsdbQueryName(a).replace(/ /g, "_")}_vs_${tsdbQueryName(b).replace(/ /g, "_")}`;
  for (const e of [q(home, away), q(away, home)]) { // either team order (a source may list home/away swapped)
    let j = null;
    try {
      const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=${encodeURIComponent(e)}`, EH);
      if (r.status === 429) { try { await env.STATE.put("tsdb:cool", "1", { expirationTtl: 60 }); } catch {} return null; }
      if (!r.ok) return null;
      j = await r.json();
    } catch { return null; }
    const m = tsdbMatchEvent(j.event || j.events, home, away, date);
    if (m) { const ko = tsdbParseKo(m); if (!ko) return null;
      try { await env.STATE.put(ck, JSON.stringify({ ko: new Date(ko).toISOString(), src: "tsdb", at: Date.now() }), { expirationTtl: 86400 }); } catch {}
      return { ko, cached: false }; }
  }
  return null;
}
async function tsdbKoCheck(env, evs) { // evs: espnEvents-shaped [{home, away, date}]; returns {evs, disputed, unverified}
  let disputed = 0, unverified = 0;
  for (const e of evs) {
    if (!e || !e.home || !e.away || !e.date) continue;
    const hk = teamKey(e.home), ak = teamKey(e.away);
    if (hk.women || ak.women || hk.youth || ak.youth) continue; // TSDB search cannot tell women's/youth fixtures apart — skip, ESPN stands unflagged
    const date = String(e.date).slice(0, 10);
    const r = await tsdbSearch(env, e.home, e.away, date);
    if (!r || !r.ko) { e.koUnverified = true; unverified++; continue; }
    const ek = Date.parse(e.date), tk = r.ko;
    if (!ek || !tk || Math.abs(ek - tk) <= 5 * 60000) continue; // agrees (5-min tolerance, same as fmKoCheck)
    e.date = new Date(tk).toISOString(); e.koDisputed = true; disputed++; // TSDB wins, but flagged — a human can see the disagreement
  }
  return { evs, disputed, unverified };
}
// KO cross-check (owner 2026-11-16; Eritrea x Guinea: ESPN said 17:00Z, CAF + FotMob 16:00Z):
// ESPN is trusted for the MATCH LIST, but its KO time is verified against FotMob's status.utcTime
// (the absolute field; FotMob's display `time` is utcTime+1h). When they disagree by >5 min the
// FotMob time wins — in the 16-match Nov 16 cross-check FotMob matched CAF exactly and ESPN was
// the only dissenter. Fail-closed: FotMob unreachable/empty, or a team unresolvable -> ESPN kept.
// Runs BEFORE the sb: cache put, so corrected times are what gets cached. Cost: one shared
// fmday: bundle read per date (cached 15 min), zero extra HTTP when the bundle is warm.
async function fmKoCheck(env, lg, dates, evs) { // evs: espnEvents-shaped [{home, away, date}]; returns {evs, fixed}
  let fb = null;
  try { fb = await fotmobEvents(env, lg, dates); } catch {}
  if (!fb || !fb.length) return { evs, fixed: 0 };
  const byKey = new Map();
  for (const f of fb) {
    const hk = teamKey(f.home || "").k, ak = teamKey(f.away || "").k;
    if (!hk || !ak) continue;
    byKey.set(hk + "|" + ak, f); byKey.set(ak + "|" + hk, f); // either orientation (a source may list home/away swapped)
  }
  let fixed = 0;
  for (const e of evs) {
    const hk = teamKey(e.home || "").k, ak = teamKey(e.away || "").k;
    if (!hk || !ak) continue;
    const f = byKey.get(hk + "|" + ak); if (!f || !f.date) continue;
    const ek = Date.parse(e.date), fk = Date.parse(f.date);
    if (!ek || !fk || Math.abs(ek - fk) <= 5 * 60000) continue;
    e.date = f.date; fixed++;
  }
  return { evs, fixed };
}

// ---- cupDay FotMob fallback (2026-11-16): ESPN scoreboard is dead from the Worker; FotMob day bundles carry the cup ties ----
const fmCupLogo = (id) => (id ? `https://images.fotmob.com/image_resources/logo/teamlogo/${id}.png` : ""); // verified 200 for 9823 (plain .png and _small.png)
function fmCupNameOk(n, p) { // fmNameOk + " Final Stage" (UCL/CAF knockout phase is a separate FotMob league name)
  if (fmNameOk(n, p)) return true;
  return n.startsWith(p) && n.slice(p.length).startsWith(" Final Stage");
}
function fmCupMatchLeagues(j, lg) { // FotMob leagues of one day bundle that belong to ESPN lg (cup version: Final Stage names)
  const m = FM_LG[lg]; if (!m) return [];
  return (j?.leagues || []).filter((L) => L.ccode === m[1] && fmCupNameOk(L.name || "", m[0]) && !(m[2] && (L.name || "").startsWith(m[2]))).flatMap((L) => L.matches || []);
}
const FM_CUP_SLUGS = { "final": "final", "finals": "final", "1/2": "semifinals", "1/4": "quarterfinals", "1/8": "round-of-16", "1/16": "round-of-32",
  "1/32": "round-of-64", "1/64": "round-of-128", "semi-finals": "semifinals", "semi-final": "semifinals", "semifinals": "semifinals",
  "quarter-finals": "quarterfinals", "quarter-final": "quarterfinals", "quarterfinals": "quarterfinals",
  "bronze": "third-place", "3rd place": "third-place", "third place": "third-place",
  "16th finals": "round-of-32", "8th finals": "round-of-16", "4th finals": "quarterfinals", "2nd finals": "semifinals",
  "1st round": "first-round", "2nd round": "second-round", "3rd round": "third-round", "4th round": "fourth-round", "5th round": "fifth-round",
  "1st preliminary round": "first-preliminary-round", "2nd preliminary round": "second-preliminary-round",
  "preliminary round": "preliminary-round", "1st qualifying round": "first-qualifying-round",
  "2nd qualifying round": "second-qualifying-round", "3rd qualifying round": "third-qualifying-round", "qualifying round": "qualifying-round",
  "1": "first-round", "2": "second-round", "3": "third-round", "4": "fourth-round", "5": "fifth-round",
  "play-offs": "knockout-round-playoffs", "playoffs": "knockout-round-playoffs", "play-off round": "playoff-round", "playoff round": "playoff-round" };
function fmCupSlug(stage) { // FotMob tournamentStage -> ESPN season slug ("" when unknown: the tie still posts, just without a round label)
  const s = String(stage || "").trim().toLowerCase();
  if (/group/i.test(s)) return "group-stage"; if (/regular/i.test(s)) return "regular-season"; if (/league/i.test(s)) return "league-phase";
  if (FM_CUP_SLUGS[s]) return FM_CUP_SLUGS[s];
  const m = s.match(/^(\d+)(?:st|nd|rd|th)\s+round$/); if (m) return { 1: "first-round", 2: "second-round", 3: "third-round", 4: "fourth-round", 5: "fifth-round" }[m[1]] || "";
  return "";
}
async function fmCupLeg(env, lg, stage, mid, cache) { // single-leg tie? true = single, false = two-legged, null = unknown (fetch failed; fail closed, retry next tick)
  const k = lg + "|" + stage; if (cache.has(k)) return cache.get(k);
  let v = null; try { v = await env.STATE.get("fmleg:" + k); } catch {}
  if (v === "1" || v === "2") { cache.set(k, v === "1"); return v === "1"; }
  try { const r = await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA);
    if (r.ok) { const d = await r.json(); const ib = d?.content?.matchFacts?.infoBox;
      if (ib && "legInfo" in ib) { const li = ib.legInfo; v = li == null || li.bestOf === 1 ? "1" : typeof li.bestOfNum === "number" ? "2" : null; } }
  } catch {}
  if (v) { try { await env.STATE.put("fmleg:" + k, v, { expirationTtl: 30 * 86400 }); } catch {} cache.set(k, v === "1"); return v === "1"; }
  cache.set(k, null); return null; // failure is cached per-call only (one details fetch per (lg, stage) per call), never in KV
}
async function fotmobCupDay(env, lg, day) { // -> cupDay-shaped events; [] when the league has none that day; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = []; const legCache = new Map(); let legUnknown = false;
  for (const d of [day, ymdShift(day, -1)]) { // previous day too: a 00:xxZ KO may sit in either bundle (FotMob buckets by UTC date)
    const j = await fmBundleCached(env, d); if (!j) continue; loaded = true;
    for (const mt of fmCupMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || ymd(new Date(ko)) !== day || seen.has(mt.id)) continue; seen.add(mt.id); // cupDay days are UTC (ESPN scoreboard semantics)
      const done = !!st.finished, reason = st.reason?.long || "", slug = fmCupSlug(mt.tournamentStage || "");
      const koGate = done && !/group|regular|league/i.test(slug) && !/postpon|cancel|abandon|suspend|delay/i.test(reason);
      const hs = mt.home?.score, as = mt.away?.score, hPen = mt.home?.penScore, aPen = mt.away?.penScore, elim = mt.eliminatedTeamId ?? null;
      const aggRaw = st.aggregatedStr || ""; // "H - A" in current-match home-away order
      let win = null, agg = "", pens = "", ag = false;
      if (koGate) {
        if (hPen != null && aPen != null && hPen !== aPen) { win = hPen > aPen ? "h" : "a"; pens = `${Math.max(hPen, aPen)}-${Math.min(hPen, aPen)}`; } // shootout: most reliable
        else if (elim != null) { win = elim === mt.home?.id ? "a" : elim === mt.away?.id ? "h" : null; // eliminated team is the loser
          if (win) { const m = aggRaw.match(/(\d+)\s*-\s*(\d+)/); if (m) { agg = win === "h" ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1]}`; if (m[1] === m[2] && hPen == null && aPen == null) ag = true; } } } // level agg + no pens = away goals (UEFA abolished 2021; CAF still uses them)
        else if (aggRaw) { const m = aggRaw.match(/(\d+)\s*-\s*(\d+)/); if (m && m[1] !== m[2]) { win = +m[1] > +m[2] ? "h" : "a"; agg = win === "h" ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1]}`; } } // 2nd leg with agg but no elim flag (defensive)
        else if (hs != null && as != null && hs !== as) { const single = await fmCupLeg(env, lg, mt.tournamentStage || "", mt.id, legCache); // finished, no elim/agg/pens, unequal score: 1st leg or single-leg tie?
          if (single === true) win = hs > as ? "h" : "a"; else if (single === null) legUnknown = true; } // 2nd leg without agg/elim: win stays null (the score alone cannot decide the tie)
      }
      out.push({ id: "fm" + mt.id, date: st.utcTime, st: done ? "post" : st.started ? "in" : "pre", slug,
        home: mt.home?.name || "", away: mt.away?.name || "", hid: "fm" + (mt.home?.id ?? ""), aid: "fm" + (mt.away?.id ?? ""),
        hs: hs ?? "", as: as ?? "", hl: fmCupLogo(mt.home?.id), al: fmCupLogo(mt.away?.id),
        hso: hPen ?? "", aso: aPen ?? "", win, agg: agg.replace(/\.0/g, ""), pens, ag });
    }
  }
  if (!loaded) return null;
  out.legUnknown = legUnknown; // array property (same tick only; dropped by the JSON cache round-trip, the TTL was already decided)
  return out;
}

async function t2Day(env, lg, ymd, ttl) { // events of one day (ESPN single-date scoreboard; date ranges return 400)
  const key = `t2sb:${lg}:${ymd}`;
  if (ttl) { const c = await env.STATE.get(key, "json"); if (c && c.length) return c; } // 2026-11-17: a cached [] is a MISS, not a result — [] is truthy and poisoned the standings (Nations League never posted)
  let ev = null;
  const fb = await fotmobDay(env, lg, ymd); if (fb) ev = fb; // owner 2026-11-16: FotMob FIRST, ESPN fallback — same flip as espnEvents
  if (!ev || !ev.length) {
    try {
      const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${ymd}`, EH); if (r.ok) { const j = await r.json();
        ev = (j.events || []).map((e) => { const t = e.status?.type || {}; const cs = e.competitions?.[0]?.competitors || [];
          return { id: e.id, ko: Date.parse(e.date), st: t.state, done: !!t.completed, name: t.name, teams: cs.map((c) => c.team?.id) }; })
          .filter((e) => t2ymdDZ(e.ko) === ymd); }
    } catch {}
  }
  if (!ev || !ev.length) { // 2026-11-17: koFetchDay is the proven direct ESPN path (?job=kickoff returns 42 events) — use it when FotMob + the scoreboard branch yield nothing
    try {
      const ko = await koFetchDay(env, lg, ymd);
      const mapped = (ko || []).map((e) => ({ id: e.id, ko: Date.parse(e.date), st: e.st, done: e.st === "post", name: e.stName, teams: [], home: e.home, away: e.away })).filter((e) => e.ko && t2ymdDZ(e.ko) === ymd);
      if (mapped.length) ev = mapped;
    } catch {}
  }
  if (!ev) return null;
  if (ev.length && ev.some((e) => e.done)) await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: Math.max(60, ttl || 240) }); // 2026-11-17: never cache [] or an all-pre result — an unfinished matchday must be re-fetched next tick, or a stale pre-match bundle blocks the standings
  return ev;
}
const t2Terminal = (e) => e.done || /POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED/i.test(e.name || "");

// Standings-staleness check (was inline in table2Tick): true when ESPN's table has not yet
// reflected today's finished games. Works with ESPN team ids (e.teams) OR, for FotMob-first
// events (teams: []), with team names resolved through the table rows (T.rows carry r.en).
function t2Stale(doneT, T, snap) {
  if (!snap) return false;
  const byId = Object.fromEntries(T.rows.map((r) => [r.id, r.P]));
  const byName = Object.fromEntries(T.rows.map((r) => [teamKey(r.en || "").k, r.id]));
  const idsOf = (e) => (e.teams && e.teams.length ? e.teams : [byName[teamKey(e.home || "").k], byName[teamKey(e.away || "").k]].filter(Boolean));
  return doneT.some((e) => idsOf(e).some((id) => id && snap[id] != null && !(byId[id] > snap[id])));
}

async function t2Standings(env, C) { // -> {rows, sig, psig, n} with clean Arabic names, or {err}
  let j; try { j = await (await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${C.lg}/standings`, EH)).json(); } catch { return { err: "standings fetch" }; }
  const en = j.children?.[0]?.standings?.entries || []; if (en.length < 10) return { err: "no table" };
  const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
  if (en.some((e) => isBanned(e.team?.displayName || "") || isBanned(e.team?.name || ""))) return { err: "banned team in table" };
  let rows = en.map((e) => ({ id: String(e.team?.id || ""), en: e.team?.displayName || "", logo: e.team?.logos?.[0]?.href || "", rank: st(e, "rank"),
    P: st(e, "gamesPlayed"), W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"),
    PTS: st(e, "points"), note: e.note?.description || "" }))
    .sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.PTS - a.PTS || b.GD - a.GD || b.GF - a.GF);
  rows.forEach((r, i) => { if (!r.rank) r.rank = i + 1; });
  const need = [];
  for (const r of rows) { r.ar = T2_NAMES[r.id] || tr(r.en); if (/\{\{|[A-Za-z]/.test(r.ar)) need.push(r); }
  if (need.length) { // network chain (wiki/wikidata/Gemini) but never a bare transliteration on a table
    const { got, how } = await resolveNames(need.map((r) => "T" + r.en), env);
    for (const r of need) { const a = got["T" + r.en]; if (!a || /[A-Za-z]/.test(a) || /translit/i.test(how?.["T" + r.en] || "")) return { err: "unverified name " + r.en }; r.ar = a; }
  }
  for (const r of rows) { const g = guardText(r.ar, true); if (g.block) return { err: "guard " + r.en }; r.ar = g.text; }
  const cnt = {}; rows.forEach((r) => (cnt[r.P] = (cnt[r.P] || 0) + 1));
  const n = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || b - a)[0];
  const sig = rows.map((r) => [r.id, r.P, r.W, r.D, r.L, r.GF, r.GA, r.PTS].join(",")).join(";");
  const psig = rows.map((r) => [r.id, r.PTS].join(",")).join(";"); // order + points only (used for data-only corrections)
  return { rows, sig, psig, n };
}

// last-5 league form (domestic leagues only): ESPN team schedule (league games only, one request per team), cached in KV t2form:<lg>
// {teamId: {n: completed games, f: "WDLWW" newest first, t}}. A cached entry is valid only while n === the team's games played in the table.
// 2026-11-24 (end-round wiring): the schedule returns EVERY tournament in the league — for arg.1 that is
// Apertura (16) + Clausura (16) + playoffs (1) = 33, so n NEVER equalled P=16 and ARG form never
// validated. The events carry no season slug, but they DO carry seasonType.name ("Torneo Clausura"
// vs "Clausura - Round of 16" vs "Torneo Apertura", verified live 24 Nov). Completed events are
// grouped by regular-season tournament (playoff-ish names excluded) and only the LATEST tournament
// counts (largest group, tie-break latest date); when no seasonType info exists at all, the old
// all-completed behaviour is kept, so T2 leagues are unaffected.
async function t2Form(env, C, T, o = {}) {
  if (C.uefa) return { fetched: 0, bad: [] };
  const key = `t2form:${C.lg}`, cache = JSON.parse((await env.STATE.get(key)) || "{}"), max = o.max ?? 20;
  const need = T.rows.filter((r) => o.all || !cache[r.id] || cache[r.id].n !== r.P).slice(0, max);
  let fetched = 0;
  for (let i = 0; i < need.length; i += 6) await Promise.all(need.slice(i, i + 6).map(async (r) => {
    try { fetched++;
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${C.lg}/teams/${r.id}/schedule`, EH)).json();
      const res = (j.events || []).map((e) => { const c = e.competitions?.[0] || {}; if (!c.status?.type?.completed) return null;
        const me = (c.competitors || []).find((x) => String(x.team?.id) === r.id), op = (c.competitors || []).find((x) => String(x.team?.id) !== r.id); if (!me || !op) return null;
        const sc = (x) => Number(typeof x.score === "object" ? x.score?.value ?? x.score?.displayValue : x.score);
        const a = sc(me), b = sc(op); const g = Number.isFinite(a) && Number.isFinite(b) ? (a > b ? "W" : a < b ? "L" : "D") : me.winner ? "W" : op.winner ? "L" : "D";
        return { t: Date.parse(e.date), g, s: e.seasonType?.name || "" }; }).filter(Boolean).sort((x, y) => y.t - x.t);
      const leagueRes = t2LeagueGames(res); // latest regular-season tournament only (see header comment)
      cache[r.id] = { n: leagueRes.length, f: leagueRes.slice(0, 5).map((x) => x.g).join(""), t: Date.now() };
    } catch {} }));
  if (fetched) await env.STATE.put(key, JSON.stringify(cache), { expirationTtl: 86400 * 60 });
  const bad = T.rows.filter((r) => !cache[r.id] || cache[r.id].n !== r.P).map((r) => r.en);
  T.form = Object.fromEntries(T.rows.filter((r) => cache[r.id] && cache[r.id].n === r.P).map((r) => [r.id, cache[r.id].f])); // never show a form that disagrees with the table
  return { fetched, bad };
}

function t2LeagueGames(res) { // pure: completed schedule events (newest-first, {t, g, s: seasonType.name}) -> the current tournament's league games only. Groups by regular-season tournament name, drops playoff-ish tournaments, keeps the largest group (tie-break: latest game). No seasonType info at all -> return all events (old behaviour).
  if (!res.length || !res.some((x) => x.s)) return res;
  const PLAYOFF = /round of|quarter|semifinal|final|playoff/i;
  const groups = new Map();
  for (const x of res) { if (PLAYOFF.test(x.s || "")) continue; const g = groups.get(x.s) || []; g.push(x); groups.set(x.s, g); }
  if (!groups.size) return res;
  return [...groups.values()].sort((a, b) => b.length - a.length || b[0].t - a[0].t)[0];
}

function t2Layers(C, T, kind) { // -> Cloudinary layer list for base kahwa_br/t2_<key>
  const rows = T.rows, N = rows.length, P = N > 24 ? T2_LAY.d : C.uefa ? T2_LAY.r : T2_LAY.rf, rh = (T2_LAY.rows_y1 - T2_LAY.rows_y0) / N, IL = [];
  const cy = (i) => Math.round(T2_LAY.rows_y0 + rh * (i + 0.5));
  const txt = (s, size, col, g, x, y, extra = "") => IL.push(`l_text:Cairo@google_${size}_700:${cenc(guardText(String(s), true).text)},co_rgb:${col}${extra}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const at = (s, size, col, cx, y) => txt(s, size, col, "center", Math.round(cx - 540), Math.round(y - 675));
  const rect = (x0, y0, x1, y1, col, op = 100) => IL.push(`l_kahwa_br:t2_px,w_${Math.max(1, Math.round(x1 - x0))},h_${Math.max(1, Math.round(y1 - y0))},c_scale,e_colorize:100,co_rgb:${col},o_${op}/fl_layer_apply,g_north_west,x_${Math.round(x0)},y_${Math.round(y0)}`);
  // zones
  const zid = rows.map((r) => T2_ZONES.find((z) => z[0].test(r.note || "")) || null);
  if (!C.uefa) { // domestic: zones only as contiguous runs from the top (Europe) and from the bottom (relegation); isolated ESPN notes are ignored
    let top = 0; while (top < N && zid[top] && !/^r/.test(zid[top][1])) top++;
    let bot = N - 1; while (bot >= 0 && zid[bot] && /^r(el|po)/.test(zid[bot][1])) bot--;
    for (let i = top; i <= bot; i++) zid[i] = null;
  }
  const zones = []; zid.forEach((z, i) => { const k = z ? z[1] : ""; if (zones.length && zones[zones.length - 1].k === k) zones[zones.length - 1].to = i; else zones.push({ k, z, from: i, to: i }); });
  const legend = [];
  zones.forEach((Z, zi) => { if (!Z.z) return; const top = T2_LAY.rows_y0 + rh * Z.from, bot = T2_LAY.rows_y0 + rh * (Z.to + 1), col = Z.z[3];
    rect(T2_LAY.zbar[0], top + 2, T2_LAY.zbar[1], bot - 2, col);
    const lab = Z.z[2]; let sz = P.lab; while (sz > 15 && lab.length * sz * 0.5 + 12 > bot - top) sz--; // below 15 px a side label is not legible -> footer legend
    if (lab.length * sz * 0.5 + 12 <= bot - top) { rect(T2_LAY.strip[0], top + 2, T2_LAY.strip[1], bot - 2, col, 13); txt(lab, sz, col, "center", Math.round(T2_LAY.strip_x - 540), Math.round((top + bot) / 2 - 675), ",a_270"); }
    else if (!legend.some((x) => x[1] === Z.z[1])) legend.push(Z.z);
    if (zi > 0) rect(40, top - 1, 1040, top + 1, col, 70); });
  zones.forEach((Z, zi) => { if (zi > 0 && !Z.z && zones[zi - 1].z) { const top = T2_LAY.rows_y0 + rh * Z.from; rect(40, top - 1, 1040, top + 1, zones[zi - 1].z[3], 70); } });
  // rows
  rows.forEach((r, i) => { const y = cy(i), z = zid[i], c = P.cols;
    at(r.rank, P.rank, z ? z[3] : "AEB8D6", P.rank_x, y);
    if (r.logo) IL.push(`l_fetch:${t2b64(T2_DARK.has(r.id) ? `https://a.espncdn.com/i/teamlogos/soccer/500-dark/${r.id}.png` : r.logo)},w_${P.crest},h_${P.crest},c_pad,b_rgb:00000000/fl_layer_apply,g_center,x_${P.crest_x - 540},y_${y - 675}`);
    const maxw = P.name_r - P.name_l - 8; let ns = P.name; const est = (s) => [...r.ar].reduce((a, ch) => a + (ch === " " ? 0.28 : 0.58), 0) * s;
    while (ns > P.name - 7 && est(ns) > maxw) ns--;
    txt(r.ar, ns, "FFFFFF", "east", 1080 - P.name_r, y - 675);
    at(r.P, P.num, "E8ECF7", c.P, y); at(r.W, P.num, "E8ECF7", c.W, y); at(r.D, P.num, "E8ECF7", c.D, y); at(r.L, P.num, "E8ECF7", c.L, y);
    at(r.GF, P.num, "AEB8D6", c.GF, y); at(r.GA, P.num, "AEB8D6", c.GA, y);
    at(r.GD > 0 ? "+" + r.GD : String(r.GD), P.num, r.GD > 0 ? "7CF0B0" : r.GD < 0 ? "FF8A95" : "C9D1E8", c.GD, y);
    at(r.PTS, P.num, "0A0F1E", c.PTS, y);
    if (P.form_x && T.form && T.form[r.id]) [...T.form[r.id]].slice(0, 5).forEach((ch, k) => { // last 5, most recent = leftmost (as beIN)
      const x = P.form_x + (k - 2) * (P.dot + P.dot_gap); IL.push(`l_kahwa_br:t2f_${ch.toLowerCase()}/fl_layer_apply,g_center,x_${Math.round(x - 540)},y_${y - 675}`); }); });
  // header: round number (+ chip), date; footer legend for zones too short for a side label
  const nr = T2_LAY.num_r[C.key] || 375, ns2 = String(T.n);
  txt(ns2, 60, "FFD21F", "east", 1080 - nr, 141 - 675);
  const chip = { prov: "مؤقت", update: "محدّث", corr: "تصحيح" }[kind];
  if (chip) txt(chip, 28, "FFFFFF", "east", 1080 - (nr - 34 * ns2.length - 16), 146 - 675);
  const d = new Date(Date.now() + 3600000); txt(`${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`, 21, "9AA6C8", "west", 50, 168 - 675);
  let lx = 1036; for (const z of legend) { rect(lx - 12, 1316, lx, 1328, z[3]); lx -= 20; txt(z[2], 18, "C9D1E8", "east", 1080 - lx, 1322 - 675); lx -= Math.round([...z[2]].length * 10.5) + 30; }
  return IL;
}

async function t2Render(env, C, T, kind) { // -> {card, story} public URLs (PNG intermediates, final JPEG)
  const IL = t2Layers(C, T, kind), h = t2hash(IL.join("/") + C.key);
  for (const l of IL) { const m = l.match(/^l_text:[^:]+:([^,]+)/); if (m) { const s = decodeURIComponent(decodeURIComponent(m[1])); if (guardText(s, true).block) return { err: "guard layer " + s.slice(0, 40) }; } }
  let base = C.uefa ? `kahwa_br/t2v3_${C.key}` : `kahwa_br/t2v4_${C.key}`, i = 0, part = 0; // v4 = league base with the last-5 form column
  const up = async (url, id) => { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/l7scqr2u/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({})); return j.public_id || null; };
  while (i < IL.length) {
    const chunk = []; let len = 140; while (i < IL.length && len + IL[i].length < 5600) { len += IL[i].length + 1; chunk.push(IL[i++]); }
    const id = await up(`${T2_CLD}/${chunk.join("/")}/${base}.png`, `t2c_${h}_${++part}`);
    if (!id) return { err: "cloudinary chain step " + part };
    base = id;
  }
  const card = `${T2_CLD}/q_90/${base}.jpg`;
  const story = `${T2_CLD}/c_fill,w_1080,h_1920/e_blur:1800/e_brightness:-55/l_${base.replace(/\//g, ":")},w_1080/fl_layer_apply,g_center/q_90/${base}.jpg`; // 9:16: card over its own blurred copy
  return { card, story, layers: IL.length, steps: part };
}

function t2Caption(C, T, kind) {
  const lead = T.rows[0], tags = `#[[${C.ar}]] #الترتيب`;
  const head = { round: `📊 ترتيب ${C.ar} بعد الجولة ${T.n}`, prov: `📊 ترتيب ${C.ar} المؤقت في الجولة ${T.n}`,
    update: `📊 ترتيب ${C.ar} محدّثًا بعد المباراة المؤجلة`, corr: `✅ تصحيح: ترتيب ${C.ar} بعد الجولة ${T.n}`, data: `📊 تحديث ترتيب ${C.ar}` }[kind];
  return `${head}\n🥇 ${lead.ar} في الصدارة برصيد ${t2pts(lead.PTS)}\n\n${tags}`;
}

async function t2Publish(env, C, T, kind, dry, out, why, sim = false, now = Date.now()) { // sim: dry publish but keep state (tests)
  if (EMERALD_ON(env)) { // 2026-11-24 end-round card: the table body is rendered by POST /render-table and composited over the static emerald end-round base (emeraldEndroundCard). On ANY failure the card fails LOUDLY (guardLog emerald_endround_fail + text-only post) — NEVER the legacy t2 base. History is still marked so the round is not retried; no story in emerald mode.
    const msg = await resolveCheap(t2Caption(C, T, kind), env);
    let image = "";
    try {
      image = await emeraldEndroundCard(env, { lg: C.lg, lgAr: C.ar, zone: "", rnd: T.n, payload: await endroundPayloadFromT2(env, C, T) });
      if (!dry) { image = await firstGoodImage([image]); if (!image) throw new Error("firstGoodImage-empty"); }
    } catch (e) { await guardLog(env, "emerald_endround_fail", msg, [C.lg, kind, "round " + T.n, String(e && e.message || e).slice(0, 80)]); image = ""; }
    const n0 = out.length;
    FP_SUB = kind + ":" + C.lg; try { await send2(env, "table2", msg, dry, out, image); } finally { FP_SUB = ""; }
    if (out.length === n0) { out.push({ lg: C.lg, kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
    Object.assign(out[out.length - 1], { lg: C.lg, t2kind: kind, why, story: "", round: T.n, emerald_endround: image ? "card" : "text-only" });
    if (!dry || sim) {
      const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind });
      await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
      await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
    }
    return true;
  }
  const R = sim && env.T2_NORENDER ? { card: "(not rendered in logic test)", story: "" } : await t2Render(env, C, T, kind);
  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  const msg = await resolveCheap(t2Caption(C, T, kind), env);
  const n0 = out.length;
  FP_SUB = kind + ":" + C.lg; try { await send2(env, "table2", msg, dry, out, R.card); } finally { FP_SUB = ""; } // Buffer -> Zernio -> WoopSocial -> Make (send2 applies tagify, BANNED, day cap, ENABLED2, name guard)
  if (out.length === n0) { out.push({ lg: C.lg, kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
  Object.assign(out[out.length - 1], { lg: C.lg, t2kind: kind, why, story: R.story, round: T.n, layers: R.layers, steps: R.steps });
  if (!dry && env.ENABLED2 === "true" && env.TABLE_V2_STORY !== "false") { try { await postStory(env, { kind: "table2" }, msg.split("\n")[0], "", R.story); } catch {} } // story plan (prio 4) -> quota gate (30/24h), never Make
  if (!dry || sim) {
    const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind });
    await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
    await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
  }
  return true;
}

// one tick (every 5 min from cron-job.org -> GET /table2?k=..., or the */5 cron slot when TABLE_V2_CRON=slot). Publishes at most ONE card.
async function table2Tick(env, o = {}) {
  const out = [], now = o.now || Date.now(), dry = !!o.dry || env.ENABLED2 !== "true"; // nothing is marked as posted while publishing is off
  if (!o.force) { if (await env.STATE.get("t2lock")) return [{ skip: "locked" }]; await env.STATE.put("t2lock", "1", { expirationTtl: 120 }); }
  try {
    if (!o.force && env.ROUND_ALBUM !== "false") { if (EMERALD_ON(env)) { try { const q = JSON.parse((await env.STATE.get("albq")) || "[]"); const due = q.find((x) => (x.due || 0) <= now); if (due) { await guardLog(env, "emerald_endround_blocked", "", ["albq-held", due.key]); out.push({ albumDrain: { key: due.key, held: "emerald_endround_blocked" } }); } } catch {} } else { const ad = await albDrain(env, now, dry); if (ad) { out.push({ albumDrain: ad }); return out; } } } // queued after-round album due -> this tick publishes only that (emerald: held, never drained — a queued legacy album must not post while emerald is on; it goes stale after 14h)
    if (!o.force) { const sp = await env.STATE.get("t2scp"); if (sp) { await env.STATE.delete("t2scp"); const C = T2_COMPS.find((c) => c.lg === sp); if (C && LG_LOGO[C.lg]) { if (EMERALD_ON(env)) { await guardLog(env, "emerald_endround_blocked", "", [C.lg, "scorers-held"]); out.push({ lg: C.lg, skip: "emerald_endround_blocked (scorers card is legacy-base)" }); } else { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } } return out; } }
    for (const C of T2_COMPS.filter((c) => !o.lg || c.lg === o.lg)) {
      if (o.force) { const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); continue; } const F = await t2Form(env, C, T); if (F.bad.length) out.push({ lg: C.lg, formMismatch: F.bad }); await t2Publish(env, C, T, o.kind || "round", true, out, "forced preview"); continue; }
      const today = t2ymdDZ(now), tom = t2ymdDZ(now + 86400000);
      let evT = await t2Day(env, C.lg, today, 1800); if (!evT) { out.push({ lg: C.lg, skip: "t2day null" }); continue; }
      const started = evT.filter((e) => e.ko <= now);
      if (started.length && started.some((e) => !t2Terminal(e))) evT = (await t2Day(env, C.lg, today, 0)) || evT; // live: refresh today
      const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"), last = hist[0];
      const doneT = evT.filter((e) => e.done), allT = evT.length && evT.every(t2Terminal);
      if (evT.length && allT && doneT.length) { // today's matches are over
        const dayKey = `t2day:${C.lg}:${today}`; if (await env.STATE.get(dayKey)) continue;
        const evN = await t2Day(env, C.lg, tom, 10800); if (!evN) { out.push({ lg: C.lg, skip: "t2day null (tomorrow)" }); continue; }
        const lastKO = Math.max(...doneT.map((e) => e.ko));
        if (now - lastKO > 14 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "stale", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "stale (>14h after last kickoff), not posted" }); continue; }
        const seenK = `t2seen:${C.lg}:${today}`, seen = +(await env.STATE.get(seenK) || 0);
        if (!seen) { if (!dry || o.sim) await env.STATE.put(seenK, String(now), { expirationTtl: 172800 }); // settle: wait one more tick
          if (!C.uefa && !o.sim && !o._pf) { o._pf = 1; const T0 = await t2Standings(env, C); if (!T0.err) await t2Form(env, C, T0, { all: true }); } // prefetch (one league per tick: 50-subrequest limit) last-5 form (20 requests) so the posting tick stays light
          continue; }
        if (now - seen < 8 * 60000) continue;
        const roundEnds = !evN.length;
        if (!roundEnds && (C.uefa || env.TABLE_MIDROUND === "false" || doneT.length < 4)) { if (!dry || o.sim) await env.STATE.put(dayKey, "midround-skip", { expirationTtl: 172800 }); continue; }
        const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); if (!dry || o.sim) await env.STATE.put(dayKey, "err:" + T.err, { expirationTtl: 172800 }); continue; }
        const snap = JSON.parse((await env.STATE.get(`t2snap:${C.lg}`)) || "null");
        if (snap) { const stale = t2Stale(doneT, T, snap);
          if (stale) { if (now - seen > 3 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "espn-not-updated", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "ESPN table never reflected today's games" }); } continue; } }
        if (hist.some((h) => h.sig === T.sig)) { if (!dry || o.sim) await env.STATE.put(dayKey, "same-sig", { expirationTtl: 172800 }); continue; } // never an identical repost
        let kind = roundEnds ? "round" : "prov";
        if (kind === "prov" && hist.some((h) => h.n === T.n && (h.kind === "prov" || h.kind === "round"))) { if (!dry || o.sim) await env.STATE.put(dayKey, "prov-done", { expirationTtl: 172800 }); continue; }
        if (kind === "round" && hist.some((h) => h.n === T.n && h.kind === "round")) kind = "update"; // rearranged match after that round was already posted
        let F = { fetched: 0, bad: [] };
        if (!C.uefa && !o.sim) { F = await t2Form(env, C, T, { max: 8 }); if (F.bad.length && now - seen < 2 * 3600000) { out.push({ lg: C.lg, wait: "form not complete yet", bad: F.bad }); break; } } // next tick fetches the rest
        if (kind === "round" && env.ROUND_ALBUM !== "false" && !o.sim) { // table + scorers = ONE album post (daily calendar v1)
          if (!dry) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
          await t2RoundAlbum(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, F, now);
          break;
        }
        await t2Publish(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, o.sim, now);
        if (!dry || o.sim) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
        if (kind === "round" && LG_LOGO[C.lg]) { if (F.fetched <= 4) { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } else if (!dry || o.sim) await env.STATE.put("t2scp", C.lg, { expirationTtl: 7200 }); } // scorers card now, or next tick (subrequest budget)
        break; // one card per tick (subrequest budget)
      }
      // no match today (or not started): data-only changes (deduction, ESPN correction) at most every 6 h
      if (evT.length && !allT) continue;
      if (!last || (await env.STATE.get(`t2chk:${C.lg}`))) continue;
      if (!dry || o.sim) await env.STATE.put(`t2chk:${C.lg}`, "1", { expirationTtl: 6 * 3600 });
      const T = await t2Standings(env, C); if (T.err || T.psig === last.psig || hist.some((h) => h.psig === T.psig)) continue;
      { const snap = JSON.parse((await env.STATE.get(`t2snap:${C.lg}`)) || "null"); // a change caused by games (played count moved) is never a "data" post: those belong to a match day (14 h rule)
        if (!snap || T.rows.some((r) => snap[r.id] !== r.P)) continue; }
      const pend = JSON.parse((await env.STATE.get(`t2pend:${C.lg}`)) || "null");
      if (!pend || pend.psig !== T.psig) { if (!dry || o.sim) await env.STATE.put(`t2pend:${C.lg}`, JSON.stringify({ psig: T.psig, t: now }), { expirationTtl: 86400 }); continue; } // must be seen twice
      if (now - last.t < 12 * 3600000 && now - last.t > 8 * 3600000) continue; // cooldown window
      if (!C.uefa && !o.sim) await t2Form(env, C, T, { max: 8 });
      await t2Publish(env, C, T, now - last.t <= 8 * 3600000 ? "corr" : "data", dry, out, "table changed without a new match day", o.sim, now);
      if (!dry || o.sim) await env.STATE.delete(`t2pend:${C.lg}`);
      break;
    }
  } finally { if (!o.force) await env.STATE.delete("t2lock"); }
  return out;
}


// ===== Cups automation (2026-10-27, user go 10:21 "كل شيء اوتوماتيكي") =====
// Group tables (CAF CL/Confed, AFCON 2027 qualifiers, AFCON 2027 finals, WC 2030 CAF qualifiers [auto-detect], Asian Cup [flag ASIAN_CUP]),
// round cards for open-draw cups (Copa del Rey, FA Cup, Coupe de France, Algerian Cup [Wikipedia]), champion cards from TheSportsDB
// (CAF Super Cup) and Wikipedia (Algerian Super Cup, Algerian Cup final, Arab Club Champions Cup final), match card v2 for every
// qualified/champion post. Every competition switches itself on/off by date (CX windows). Stop all: CUPS_X=false; one: CX_OFF="id,id".
// Runs in the */5 cron at UTC minutes :00/:15/:30/:45 only when a competition has matches yesterday/today/tomorrow (KV cxact:<bucket>),
// otherwise that slot falls back to yt/lineup/cups. One card per tick (50-subrequest limit).
const CX_NAMES = { // verified Arabic (beIN/Arabic Wikipedia usage); indexed into the team dictionary so every path uses them
  "Lesotho": "ليسوتو", "Malawi": "مالاوي", "South Sudan": "جنوب السودان", "Somalia": "الصومال", "Gambia": "غامبيا", "Eritrea": "إريتريا",
  "Sierra Leone": "سيراليون", "Central African Republic": "إفريقيا الوسطى", "Congo": "الكونغو", "Namibia": "ناميبيا", "Burundi": "بوروندي",
  "Ethiopia": "إثيوبيا", "Rwanda": "رواندا", "Liberia": "ليبيريا", "Guinea-Bissau": "غينيا بيساو", "North Korea": "كوريا الشمالية",
  "Kyrgyz Republic": "قيرغيزستان", "Kyrgyzstan": "قيرغيزستان", "Singapore": "سنغافورة", "Tajikistan": "طاجيكستان", "Vietnam": "فيتنام",
  "Thailand": "تايلاند", "Indonesia": "إندونيسيا", "Djibouti": "جيبوتي", "Mauritius": "موريشيوس", "Eswatini": "إسواتيني", "Chad": "تشاد",
  "Sao Tome and Principe": "ساو تومي وبرينسيب", "Seychelles": "سيشل", "Hong Kong": "هونغ كونغ", "India": "الهند", "Philippines": "الفلبين",
  "Malaysia": "ماليزيا", "Turkmenistan": "تركمانستان",
  "Club Africain": "النادي الإفريقي", "FC Nouadhibou": "نواذيبو", "RSB Berkane": "نهضة بركان", "Petro de Luanda": "بترو أتلتيكو",
  "Wiliete SC": "ويليتي", "Horoya": "حوريا", "Esperance Sportive de Tunis": "الترجي التونسي", "Colombe Sportiv Du Dja Et Lobo": "كولومب سبورتيف",
  "Maghreb As De Fès": "المغرب الفاسي", "Maghreb de Fès": "المغرب الفاسي", "Azam FC": "عزام", "Red Arrows": "ريد أروز", "Réal Bamako": "ريال باماكو",
  "Club Sportif Sfaxien": "النادي الصفاقسي", "Associação Black Bulls": "بلاك بولز", "Douanes": "الجمارك", "Singida Black Stars": "سينغيدا بلاك ستارز",
  "Durban City": "ديربان سيتي", "CD Primeiro de Agosto": "بريميرو دي أغوستو", "AS Maniema Union": "مانييما يونيون", "ASKO Kara": "أسكو كارا",
  "Toluca": "تولوكا", "Palmeiras": "بالميراس", "Estudiantes de La Plata": "إستوديانتس", "Estudiantes": "إستوديانتس", "Flamengo": "فلامنغو",
  "Cruz Azul": "كروز أزول", "Auckland City": "أوكلاند سيتي",
};
for (const [k, v] of Object.entries(CX_NAMES)) teamIndexAdd(k, v);
const CX_IDN = { "10207": "الأهلي المصري", "8377": "الترجي التونسي", "18832": "الهلال السوداني", "21801": "الجيش الملكي", "8618": "الرجاء", "7501": "مولودية الجزائر", "7517": "اتحاد العاصمة", "20853": "شباب بلوزداد", "7084": "ماميلودي صنداونز" };
const CX_ARAB_CLUBS = new Set(["20220", "8392", "18816", "20219", "19221", "7501", "18832", "8377", "132912", "18827", "10207", "8380", "21801", "20853", "8618", "7517"]);
const CX_ARAB_NT = /^(Algeria|Morocco|Egypt|Tunisia|Libya|Mauritania|Sudan|Somalia|Comoros|Djibouti|Saudi Arabia|Qatar|Iraq|Jordan|Kuwait|Oman|Bahrain|Palestine|Syria|Lebanon|Yemen)$/i;
const CX_SAUDI = /\bAl[- ]?(Hilal|Nassr|Ittihad|Ahli|Shabab|Taawoun|Ettifaq|Qadsiah|Fateh|Fayha|Khaleej|Riyadh|Okhdood|Raed|Wehda|Kholood|Najma|Hazem|Orobah|Akhdoud)\b(?!.*(Omdurman|Tripoli|Benghazi|Cairo|Egypt|Libya|Sudan|Amman|Doha|Manama))|Saudi|Damac|Abha/i;
const CX_ORD = ["الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة", "السابعة", "الثامنة", "التاسعة", "العاشرة", "الحادية عشرة", "الثانية عشرة"];
const CX_AFRICA = /Algeria|Morocco|Egypt|Tunisia|Libya|Mauritania|Sudan|Somalia|Comoros|Djibouti|Nigeria|Ghana|Senegal|Mali|Guinea|Ivory|C[oô]te|Cameroon|Gabon|Congo|Angola|Zambia|Zimbabwe|South Africa|Botswana|Namibia|Mozambique|Tanzania|Kenya|Uganda|Rwanda|Burundi|Ethiopia|Eritrea|Malawi|Lesotho|Eswatini|Madagascar|Mauritius|Seychelles|Benin|Togo|Burkina|Niger|Chad|Central African|Liberia|Sierra Leone|Gambia|Cape Verde|Cabo|S[aã]o Tom|Equatorial|South Sudan/i;
// windows are Algiers dates (inclusive). Group tables:
const CX_GROUPS = [
  { id: "cafcl", lg: "caf.champions", ar: "دوري أبطال إفريقيا", sub: "دور المجموعات", logo: "cafcl", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري أبطال إفريقيا", clubs: 1 },
  { id: "cafcc", lg: "caf.confed", ar: "كأس الكونفدرالية الإفريقية", sub: "دور المجموعات", logo: "cafcc", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي كأس الكونفدرالية", clubs: 1 },
  { id: "afconq", lg: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا 2027", sub: "", logo: "afcon", win: [["2026-11-09", "2026-11-19"], ["2027-03-20", "2027-04-01"]], spots: 2, rr: 2, arabOnly: 1, hosts: ["2848", "4211", "5778"], zone: "التأهل إلى النهائيات", qualTo: "نهائيات كأس أمم إفريقيا 2027" },
  { id: "afcon", lg: "caf.nations", ar: "كأس أمم إفريقيا 2027", sub: "دور المجموعات", logo: "afcon", win: [["2027-06-18", "2027-07-06"]], spots: 2, rr: 1, third: 1, zone: "التأهل إلى ثمن النهائي", qualTo: "ثمن نهائي كأس أمم إفريقيا", minYear: 2027 },
  { id: "asian", lg: "afc.asian.cup", ar: "كأس آسيا 2027", sub: "دور المجموعات", logo: "asian", win: [["2027-01-06", "2027-01-22"]], spots: 2, rr: 1, third: 1, zone: "التأهل إلى ثمن النهائي", qualTo: "ثمن نهائي كأس آسيا", flag: "ASIAN_CUP" },
  { id: "wcq", lg: "fifa.worldq.caf", ar: "تصفيات كأس العالم 2030", sub: "إفريقيا", logo: "wcq", auto: "2027-08-01", spots: 1, rr: 2, arabOnly: 1, notes: 1, zone: "التأهل إلى كأس العالم", qualTo: "كأس العالم 2030", minYear: 2027 },
  { id: "nations", lg: "uefa.nations", ar: "دوري الأمم الأوروبية", sub: "دور المجموعات", logo: "nations", win: [["2026-09-03", "2026-11-19"]], spots: 2, rr: 2, league: "A", zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري الأمم الأوروبية" },
];
// round cards (open draw): slug -> [ties expected, Arabic name of the NEXT round]
const CX_ROUNDS = [
  { id: "copa", lg: "esp.copa_del_rey", ar: "كأس ملك إسبانيا", logo: "copa", win: [["2026-12-14", "2027-01-20"]], slugs: { "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "cdf", lg: "fra.coupe_de_france", ar: "كأس فرنسا", logo: "cdf", win: [["2026-12-17", "2027-03-08"]], slugs: { "round-of-64": [32, "دور الـ32"], "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "fa", lg: "eng.fa", ar: "كأس الاتحاد الإنجليزي", logo: "fa", win: [["2027-01-07", "2027-04-08"]], slugs: { "third-round": [32, "الدور الرابع"], "fourth-round": [16, "الدور الخامس"], "fifth-round": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "algcup", src: "wiki", page: "2026–27 Algerian Cup", ar: "كأس الجزائر", logo: "algcup", win: [["2026-12-03", "2027-05-02"]], secs: { "Round of 64": [32, "دور الـ32"], "Round of 32": [16, "ثمن النهائي"], "Round of 16": [8, "ربع النهائي"], "Quarter-finals": [4, "نصف النهائي"] }, final: "Final" },
];
// one-match finals outside ESPN
const CX_FINALS = [
  { id: "cafsc26", src: "tsdb", ev: "2598880", ar: "كأس السوبر الإفريقي", logo: "cafsc", win: [["2026-11-08", "2026-11-09"]], wiki: "2026 CAF Super Cup" },
  { id: "algsc26", src: "wiki", page: "2026 Algerian Super Cup", ar: "كأس السوبر الجزائري", logo: "algsc", win: [["2027-01-01", "2027-01-04"]] },
  { id: "arabcc27", src: "wiki", page: "2027 Arab Club Champions Cup", sec: "Final", ar: "كأس العرب للأندية الأبطال", logo: "cup", win: [["2027-07-20", "2027-08-15"]], noSaudi: 1 },
];
// knockout competitions handled by cupRun only inside their windows (cupRun keeps its always-on CUPS list)
const CUPS_WIN = [
  { k: "fifa.intercontinental_cup", ar: "كأس القارات للأندية", logo: "icc", all: 1, from: "2026-12-08", to: "2026-12-18", rmap: { "second-round": "ديربي الأمريكتين", "playoff": "كأس التحدي", "final": "النهائي" }, nx: "يواصل المشوار نحو النهائي" },
  { k: "ita.super_cup", ar: "كأس السوبر الإيطالي", logo: "supita", all: 1, nx: "ينتظر منافسه في النهائي", from: "2026-12-21", to: "2026-12-24" },
  { k: "esp.super_cup", ar: "كأس السوبر الإسباني", logo: "supesp", all: 1, nx: "ينتظر منافسه في النهائي", from: "2027-02-01", to: "2027-02-08" },
  { k: "afc.asian.cup", ar: "كأس آسيا", logo: "asian", from: "2027-01-21", to: "2027-02-06", flag: "ASIAN_CUP", koOnly: 1 },
  { k: "uefa.nations", ar: "دوري الأمم الأوروبية", logo: "nations", from: "2027-03-24", to: "2027-06-14", slugRe: /^(quarterfinals|semifinals|final)$/ },
  { k: "eng.charity", ar: "درع المجتمع الإنجليزي", logo: "fa", all: 1, from: "2027-08-01", to: "2027-08-20" },
  { k: "uefa.super_cup", ar: "كأس السوبر الأوروبي", logo: "ucl", all: 1, from: "2027-08-05", to: "2027-08-20" },
  { k: "fra.super_cup", ar: "كأس الأبطال الفرنسية", logo: "cdf", all: 1, from: "2027-07-25", to: "2027-08-31" },
  { k: "ger.super_cup", ar: "كأس السوبر الألماني", logo: "dfb", all: 1, from: "2027-08-01", to: "2027-08-31" },
];
const CX_LOGO = { "caf.champions": "cafcl", "caf.confed": "cafcc", "uefa.champions": "ucl", "uefa.europa": "uel", "uefa.europa.conf": "uecl", "eng.fa": "fa", "eng.league_cup": "carabao",
  "esp.copa_del_rey": "copa", "ita.coppa_italia": "coppa", "ger.dfb_pokal": "dfb", "fra.coupe_de_france": "cdf", "caf.nations": "afcon", "fifa.world": "wc" };
// fixed-title Wikipedia brackets (bracketRun), active inside their windows only
const BR_FIXED = { "caf.nations": { title: "2027 Africa Cup of Nations knockout stage", from: "2027-07-01", to: "2027-07-20" }, "afc.asian.cup": { title: "2027 AFC Asian Cup knockout stage", from: "2027-01-21", to: "2027-02-07", flag: "ASIAN_CUP" } };
// base layout (work/cups2/cx_layout.json)
const CX_GL = {"4x4":{"rh":51.5,"gh":40,"num":26,"crest":35,"heads":[[270,310],[528.0,568.0],[786.0,826.0],[1044.0,1084.0]],"y0":[310,568.0,826.0,1084.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"6x4":{"rh":30,"gh":40,"num":20,"crest":20,"heads":[[270,310],[442,482],[614,654],[786,826],[958,998],[1130,1170]],"y0":[310,482,654,826,998,1170],"panel":[34,214,1046,1290],"legend":1322,"num_r":395},"3x4":{"rh":73.0,"gh":40,"num":29,"crest":46,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x4":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316],[712,758]],"y0":[316,758],"panel":[34,214,1046,1152],"legend":1178,"num_r":375},"1x4":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,710],"legend":736,"num_r":375},"3x5":{"rh":58.4,"gh":40,"num":29,"crest":39,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x5":{"rh":91.6,"gh":46,"num":29,"crest":46,"heads":[[270,316],[786.0,832.0]],"y0":[316,832.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"1x5":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,806],"legend":832,"num_r":375},"3x6":{"rh":48.67,"gh":40,"num":25,"crest":33,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x6":{"rh":76.33,"gh":46,"num":29,"crest":46,"heads":[[270,316],[786.0,832.0]],"y0":[316,832.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"1x6":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,902],"legend":928,"num_r":375}};
const CX_ROUNDL = {"32":{"cols":4,"rows":8,"cw":241.0,"ch":122.5,"crest":51,"name":24,"sub":15},"16":{"cols":4,"rows":4,"cw":241.0,"ch":257.0,"crest":96,"name":24,"sub":15},
  "8":{"cols":2,"rows":4,"cw":494.0,"ch":257.0,"crest":107,"name":49,"sub":30},"4":{"cols":2,"rows":2,"cw":494.0,"ch":330,"crest":138,"name":46,"sub":28},"2":{"cols":2,"rows":1,"cw":494.0,"ch":330,"crest":138,"name":46,"sub":28}};

const cxLil = (x) => (/^ال/.test(x) ? "لل" + x.slice(2) : "ل" + x); // "لكأس" / "للدوري"
const cxDZ = (ms) => new Date(ms + 3600000).toISOString().slice(0, 10); // Algiers date YYYY-MM-DD
const cxIn = (win, d) => (win || []).some(([a, b]) => d >= a && d <= b);
const cxOff = (env, id) => env.CUPS_X === "false" || (env.CX_OFF || "").split(",").map((s) => s.trim()).includes(id);
const cxFlag = (env, f) => !f || env[f] === "true";
const cxLogoL = (key, size, cx, cy) => `${CAF_LOGO_KEYS.has(key) ? `l_${cafLayerId(key)}` : `l_kahwa_br:cxl_${key || "cup"}`},w_${size},h_${size},c_fit/fl_layer_apply,g_center,x_${Math.round(cx - 540)},y_${Math.round(cy - 675)}`; // official logos first (2026-10-28)
const cxDateTxt = (ms) => { const d = new Date(ms + 3600000); return `${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const cxDayTxt = (iso) => { const d = new Date(Date.parse(iso) + 3600000); return `${DAYS_AR[d.getUTCDay()]} ${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]}`; };

function cxTxt(IL, s, size, col, g, x, y, extra = "") { if (s === "" || s == null) return; IL.push(`l_text:Cairo@google_${size}_700:${cenc(guardText(String(s), true).text)},co_rgb:${col}${extra}/fl_layer_apply,g_${g},x_${Math.round(x)},y_${Math.round(y)}`); }
const cxAt = (IL, s, size, col, cx, cy) => cxTxt(IL, s, size, col, "center", cx - 540, cy - 675);
const cxRect = (IL, x0, y0, x1, y1, col, op = 100) => IL.push(`l_kahwa_br:t2_px,w_${Math.max(1, Math.round(x1 - x0))},h_${Math.max(1, Math.round(y1 - y0))},c_scale,e_colorize:100,co_rgb:${col},o_${op}/fl_layer_apply,g_north_west,x_${Math.round(x0)},y_${Math.round(y0)}`);
const cxFit = (s, maxw, size, min) => { const est = (z) => [...String(s)].reduce((a, ch) => a + (ch === " " ? 0.28 : 0.56), 0) * z; while (size > min && est(size) > maxw) size--; return size; };
// crest layer: ESPN logo (l_fetch) -> Cloudinary-cached TheSportsDB badge (KV crest:<id>) -> neutral shield
function cxCrestL(cr, size, cx, cy) {
  const pos = `/fl_layer_apply,g_center,x_${Math.round(cx - 540)},y_${Math.round(cy - 675)}`;
  if (cr && /^https?:/.test(cr)) return `l_fetch:${t2b64(cr)},w_${size},h_${size},c_pad,b_rgb:00000000${pos}`;
  if (cr && cr !== "none") return `l_${cr.replace(/\//g, ":")},w_${size},h_${size},c_pad,b_rgb:00000000${pos}`;
  return `l_kahwa_br:cx_noc,w_${Math.round(size * 0.9)},h_${Math.round(size * 0.9)},c_fit${pos}`;
}
const cxEspnLogo = (logo) => (logo && !/default-team-logo/.test(logo) ? logo : "");
async function cxCrest(env, id, logo) { const l = cxEspnLogo(logo); if (l) return l; if (!id) return ""; return (await env.STATE.get("crest:" + id)) || ""; }

// FotMob badge lookup -> stored as the raw badge URL in crest:<id> (the card layer builder
// fetches https URLs via l_fetch at render time, same as goal/FT/KO crests). 2026-11-20:
// TheSportsDB is DELETED here too (owner order — no publication licence; the old code
// downloaded TSDB badges and re-uploaded them to Cloudinary). Max `budget` lookups per call.
async function cxCrestPrep(env, teams, budget = 3, africa = true) {
  let used = 0;
  for (const t of teams) {
    if (used >= budget) break;
    if (!t.id || cxEspnLogo(t.logo) || (await env.STATE.get("crest:" + t.id))) continue;
    used++;
    const fm = await crestFotmob(env, t.en);
    await env.STATE.put("crest:" + t.id, fm ? fm.u : "none", { expirationTtl: fm ? 400 * 86400 : 7 * 86400 });
  }
  return used;
}

// final Cloudinary chain (PNG intermediates, final JPEG) + 9:16 story; guard every text layer first
async function cxChain(env, base, IL, tag) {
  for (const l of IL) { const m = l.match(/^l_text:[^:]+:([^,]+)/); if (m) { const s = decodeURIComponent(decodeURIComponent(m[1])); if (guardText(s, true).block) return { err: "guard layer " + s.slice(0, 40) }; } }
  const h = t2hash(IL.join("/") + base);
  let b = base, i = 0, part = 0;
  const up = async (url, id) => { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/l7scqr2u/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    return j.public_id || (/already exists/i.test(j?.error?.message || "") ? "kahwa_br/" + id : null); };
  while (i < IL.length) {
    const chunk = []; let len = 140; while (i < IL.length && len + IL[i].length < 5600) { len += IL[i].length + 1; chunk.push(IL[i++]); }
    const id = await up(`${T2_CLD}/${chunk.join("/")}/${b}.png`, `${tag}_${h}_${++part}`);
    if (!id) return { err: "cloudinary chain step " + part };
    b = id;
  }
  return { card: `${T2_CLD}/q_90/${b}.jpg`, story: cxStoryUrl(b), id: b, steps: part, layers: IL.length };
}
const cxStoryUrl = (pid) => `${T2_CLD}/c_fill,w_1080,h_1920/e_blur:1800/e_brightness:-55/l_${pid.replace(/\//g, ":")},w_1080/fl_layer_apply,g_center/q_90/${pid}.jpg`;
async function cxStoryOf(url) { // story for a card that is only a long transformation URL: upload it once, then 9:16 composite
  try { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", "sty_" + t2hash(url)); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/l7scqr2u/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    const pid = j.public_id || (/already exists/i.test(j?.error?.message || "") ? "kahwa_br/sty_" + t2hash(url) : ""); return pid ? cxStoryUrl(pid) : ""; } catch { return ""; }
}
// publish = send2 (tagify, BANNED, day cap, Buffer -> Zernio -> WoopSocial -> Make) + story (quota gate, never Make)
async function cxPublish(env, kind, msg, card, story, dry, out, extra = {}, exempt = false) {
  const n0 = out.length; const ce = CAP_EXEMPT; CAP_EXEMPT = exempt;
  try { await send2(env, kind, msg, dry, out, card); } finally { CAP_EXEMPT = ce; }
  if (out.length === n0) { out.push({ kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
  Object.assign(out[out.length - 1], { story, ...extra });
  if (!dry && env.ENABLED2 === "true" && story) { try { await postStory(env, { kind: SP_PRIO[kind] ? kind : "other" }, msg.split("\n")[0], story === "@card" ? card : "", story === "@card" ? "" : story); } catch {} } // story plan decides
  return true;
}

// ---------- match card v2 (qualified / champion) ----------
// o: {kind:"champ"|"qual", comp, logo, round, W:{ar,crest}, L:{ar,crest}, H:{ar,crest,s}, A:{ar,crest,s}, note, sub, box:{tab,l1,l2,l3}}
function cxMatchLayers(o) {
  const IL = [];
  IL.push(cxLogoL(o.logo, 116, 968, 104));
  const comp = `${o.comp}${o.round ? " · " + o.round : ""}`; cxTxt(IL, comp, cxFit(comp, 560, 28, 20), "FFD21F", "east", 1080 - 876, 40 - 675);
  cxTxt(IL, cxDateTxt(Date.now()), 21, "9AA6C8", "west", 50, 168 - 675);
  IL.push(cxCrestL(o.W.crest, 236, 540, 478));
  cxAt(IL, o.W.ar, cxFit(o.W.ar, 900, 66, 40), "FFD21F", 540, 690);
  if (o.sub) cxAt(IL, o.sub, cxFit(o.sub, 880, 34, 22), "FFFFFF", 540, 760);
  if (o.H && o.A) {
    IL.push(cxCrestL(o.H.crest, 62, 812, 862)); cxAt(IL, o.H.ar, cxFit(o.H.ar, 250, 24, 16), "E8ECF7", 812, 934);
    IL.push(cxCrestL(o.A.crest, 62, 268, 862)); cxAt(IL, o.A.ar, cxFit(o.A.ar, 250, 24, 16), "E8ECF7", 268, 934);
    cxAt(IL, o.H.s, 54, "0A0F1E", 612, 891); cxAt(IL, o.A.s, 54, "0A0F1E", 468, 891);
    if (o.note) cxAt(IL, o.note, cxFit(o.note, 800, 24, 16), "FFD21F", 540, 984);
  }
  if (o.group) { // qualified from a group: mini table (top 4) instead of a score
    cxTxt(IL, o.group.tab, 26, "0A0F1E", "east", 1080 - 916, 832 - 675);
    cxAt(IL, "لعب", 19, "9AA6C8", 330, 878); cxAt(IL, "نقاط", 19, "FFD21F", 200, 878);
    o.group.rows.slice(0, 4).forEach((r, i) => { const y = [928, 1006, 1084, 1162][i];
      cxAt(IL, r.rank, 30, r.me ? "FFD21F" : "AEB8D6", 900, y); IL.push(cxCrestL(r.crest, 46, 842, y));
      cxTxt(IL, r.ar, cxFit(r.ar, 480, 32, 22), r.me ? "FFD21F" : "FFFFFF", "east", 1080 - 800, y - 675);
      cxAt(IL, r.P, 26, "C9D1E8", 330, y); cxAt(IL, r.pts, 30, "0A0F1E", 200, y); });
    if (o.group.foot) cxAt(IL, o.group.foot, 20, "9AA6C8", 540, 1236);
  }
  if (o.box) {
    cxTxt(IL, o.box.tab, 26, "0A0F1E", "east", 1080 - 916, 1042 - 675);
    if (o.box.l1) cxAt(IL, o.box.l1, cxFit(o.box.l1, 800, 42, 26), "FFFFFF", 540, 1118);
    if (o.box.l2) cxAt(IL, o.box.l2, cxFit(o.box.l2, 800, 30, 20), "C9D1E8", 540, 1180);
    if (o.box.t3) { cxAt(IL, `غرينتش ${o.box.t3.g}`, 34, "FFD21F", 540, 1228); cxAt(IL, `الجزائر ${o.box.t3.dz}`, 22, "C9D1E8", 812, 1230); cxAt(IL, `السعودية ${o.box.t3.k}`, 22, "C9D1E8", 268, 1230); } // GMT centre = main clock
    else if (o.box.l3) cxAt(IL, o.box.l3, cxFit(o.box.l3, 800, 26, 18), "FFD21F", 540, 1230);
  }
  return IL;
}
async function cxMatchCard(env, o) { return cxChain(env, o.kind === "champ" ? "kahwa_br/cxm_champ_v2" : o.group ? "kahwa_br/cxm_qualg_v2" : "kahwa_br/cxm_qual_v2", cxMatchLayers(o), "cxm"); }

// ---------- group tables ----------
async function cxStandings(env, C, force) { // -> {groups:[{name, letter, rows}], year} or {err}
  const ck = `cxst:${C.lg}${C.season ? ":" + C.season : ""}`; let j = force ? null : await env.STATE.get(ck, "json"); // 2026-11-18: force skips the 600s cache (round-end: the cached table can be pre-final and poison the baseline)
  if (!j) { try { const r = await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${C.lg}/standings${C.season ? "?season=" + C.season : ""}`, EH); if (!r.ok) return { err: "standings http " + r.status }; j = await r.json(); } catch { return { err: "standings fetch" }; }
    await env.STATE.put(ck, JSON.stringify({ children: j.children || [], seasons: j.seasons || [] }), { expirationTtl: 600 }); }
  const year = +(j.seasons?.[0]?.year || 0);
  const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
  const groups = [];
  for (const ch of j.children || []) {
    const en = ch.standings?.entries || []; if (en.length < 3) continue;
    const gm = (ch.name || "").match(/^Group\s+([A-D])(\d+)$/i); // Nations League style: "Group A1" (league letter + group number)
    let letter, gname;
    if (gm) { if (C.league && gm[1].toUpperCase() !== C.league) continue; letter = gm[2]; gname = "المجموعة " + gm[2]; }
    else { letter = ((ch.name || "").match(/Group\s+([A-L])\b/i) || [])[1]; if (!letter) continue; gname = "المجموعة " + CX_ORD["ABCDEFGHIJKL".indexOf(letter.toUpperCase())]; }
    const rows = en.map((e) => ({ id: String(e.team?.id || ""), en: e.team?.displayName || "", logo: cxEspnLogo(e.team?.logos?.[0]?.href || ""), rank: st(e, "rank"),
      P: st(e, "gamesPlayed"), W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"), PTS: st(e, "points"), note: e.note?.description || "" }))
      .sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.PTS - a.PTS || b.GD - a.GD || b.GF - a.GF);
    rows.forEach((r, i) => { r.rank = i + 1; });
    groups.push({ letter: letter.toUpperCase(), name: gname, rows });
  }
  groups.sort((a, b) => a.letter.localeCompare(b.letter));
  return { groups, year };
}
function cxCards(C, groups) { // -> [[group,...], ...] max 4 groups of 4 (3 groups of 5-6) per card; banned groups dropped whole
  let G = groups.filter((g) => !g.rows.some((r) => isBanned(r.en)) && !g.rows.some((r) => /^TBD$/i.test(r.en)));
  if (C.arabOnly) G = G.filter((g) => g.rows.some((r) => CX_ARAB_NT.test(r.en)));
  if (!G.length) return [];
  const per = G[0].rows.length > 4 ? 3 : 4, k = Math.ceil(G.length / per), size = Math.ceil(G.length / k), out = [];
  for (let i = 0; i < G.length; i += size) out.push(G.slice(i, i + size));
  return out;
}
function cxGroupGeom(ng, n) { // same maths as make_cx_bases.group_layout
  const key = `${ng}x${n}`; if (CX_GL[key]) return CX_GL[key];
  const top = 214, colh = 42, gh = ng > 2 ? 40 : 46, gap = 12, avail = 1290 - top - colh - 14 - ng * gh - (ng - 1) * gap, rh = Math.min(avail / (ng * n), ng <= 2 ? 96 : 80);
  let y = top + colh + 14; const heads = [], y0 = [];
  for (let g = 0; g < ng; g++) { heads.push([y, y + gh]); y0.push(y + gh); y += gh + rh * n + gap; }
  const pb = Math.round(Math.min(1290, y - gap + 10));
  return { rh, gh, num: Math.floor(Math.min(29, Math.max(20, rh * 0.52))), crest: Math.floor(Math.min(46, rh * 0.68)), heads, y0, panel: [34, top, 1046, pb], legend: Math.min(1288, pb + 26), num_r: 395 };
}
function cxZone(C, g, r) { // -> [colour, label] | null
  if (C.hosts && C.hosts.includes(r.id)) return ["FFC23D", "البلد المضيف"];
  if (C.notes && r.note) return /qualif/i.test(r.note) && !/third|runners|play/i.test(r.note) ? ["22D39B", C.zone] : /play|runners|third/i.test(r.note) ? ["4FB3FF", "الملحق"] : null;
  const host = C.hosts && g.rows.some((x) => C.hosts.includes(x.id));
  const nonHostRank = g.rows.filter((x) => !(C.hosts || []).includes(x.id)).findIndex((x) => x.id === r.id) + 1;
  if (nonHostRank && nonHostRank <= (host ? C.spots - 1 : C.spots)) return ["22D39B", C.zone];
  if (C.third && r.rank === 3) return ["4FB3FF", "أفضل ثوالث"];
  return null;
}
async function cxGroupLayers(env, C, groups, k, now) {
  const n = groups[0].rows.length, Lg = cxGroupGeom(groups.length, n), IL = [], P = { rank_x: 1000, crest_x: 950, name_r: 914, name_l: 654, cols: { P: 614, W: 552, D: 490, L: 428, GF: 360, GA: 298, GD: 230, PTS: 144 } };
  IL.push(cxLogoL(C.logo, 112, 968, 104));
  const line = C.ar + (C.sub ? " · " + C.sub : ""); cxTxt(IL, line, cxFit(line, 560, 30, 20), "FFD21F", "east", 1080 - 876, 70 - 675);
  cxTxt(IL, String(k), 60, "FFD21F", "east", 1080 - Lg.num_r, 141 - 675);
  cxTxt(IL, cxDateTxt(now), 21, "9AA6C8", "west", 50, 168 - 675);
  const legend = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi], [h0, h1] = Lg.heads[gi];
    cxTxt(IL, g.name, cxFit(g.name, 200, Math.round(Math.min(24, (h1 - h0) * 0.56)), 14), "0A0F1E", "east", 1080 - 1022, (h0 + h1) / 2 + 1 - 675); // 2026-11-18: long names (الحادية عشرة / الثانية عشرة) overflowed the gold bar — shrink to fit 200px
    for (let i = 0; i < g.rows.length; i++) {
      const r = g.rows[i], y = Lg.y0[gi] + Lg.rh * (i + 0.5), z = cxZone(C, g, r);
      if (z) { cxRect(IL, 1032, y - Lg.rh / 2 + 3, 1038, y + Lg.rh / 2 - 3, z[0]); if (!legend.some((x) => x[1] === z[1])) legend.push(z); }
      cxAt(IL, r.rank, Lg.num, z ? z[0] : "AEB8D6", P.rank_x, y);
      IL.push(cxCrestL(await cxCrest(env, r.id, r.logo), Lg.crest, P.crest_x, y));
      const ns = cxFit(r.ar, P.name_r - P.name_l - 8, Lg.num, Lg.num - 7); cxTxt(IL, r.ar, ns, "FFFFFF", "east", 1080 - P.name_r, y - 675);
      for (const c of ["P", "W", "D", "L"]) cxAt(IL, r[c], Lg.num, "E8ECF7", P.cols[c], y);
      cxAt(IL, r.GF, Lg.num, "AEB8D6", P.cols.GF, y); cxAt(IL, r.GA, Lg.num, "AEB8D6", P.cols.GA, y);
      cxAt(IL, r.GD > 0 ? "+" + r.GD : String(r.GD), Lg.num, r.GD > 0 ? "7CF0B0" : r.GD < 0 ? "FF8A95" : "C9D1E8", P.cols.GD, y);
      cxAt(IL, r.PTS, Lg.num, "0A0F1E", P.cols.PTS, y);
    }
  }
  let lx = 1036; const ly = Lg.legend; for (const z of legend) { cxRect(IL, lx - 12, ly - 6, lx, ly + 6, z[0]); lx -= 20; cxTxt(IL, z[1], 19, "C9D1E8", "east", 1080 - lx, ly - 675); lx -= Math.round([...z[1]].length * 11) + 34; }
  return { IL, base: `kahwa_br/cxg_${groups.length}x${n}_${groups.length === 6 && n === 4 ? "v2" : "v1"}` }; // 2026-11-18: 6x4 uses v2 (rebuilt base: 6 header bars + 24 pills + 6x4 zebra; the unsigned preset cannot overwrite, so v1 stays as the broken first attempt — orphan, unused)
}
async function cxNames(env, rows, strict = true) { // verified Arabic names (no bare transliteration on a table)
  const need = [];
  for (const r of rows) { r.ar = CX_IDN[r.id] || T2_NAMES[r.id] || tr(r.en); if (/\{\{|[A-Za-z]/.test(r.ar)) need.push(r); }
  if (need.length) {
    const { got, how } = await resolveNames(need.map((r) => "T" + r.en), env);
    for (const r of need) { const a = got["T" + r.en]; if (!a || /[A-Za-z]/.test(a) || (strict && /translit/i.test(how?.["T" + r.en] || ""))) return { err: "unverified name " + r.en }; r.ar = a; }
  }
  for (const r of rows) { const g = guardText(r.ar, true); if (g.block) return { err: "guard " + r.en }; r.ar = g.text; }
  return {};
}
// clinched top spots: nobody else (hosts excluded) can still reach the team's points (ties count as "can reach"). End of group = ESPN rank.
function cxClinched(C, g) {
  const G = C.rr * (g.rows.length - 1), hosts = C.hosts || [], hostIn = g.rows.some((r) => hosts.includes(r.id)), spots = hostIn ? C.spots - 1 : C.spots;
  const cand = g.rows.filter((r) => !hosts.includes(r.id)), allDone = g.rows.every((r) => r.P >= G);
  return cand.filter((r, i) => allDone ? i < spots : cand.filter((o) => o.id !== r.id && o.PTS + 3 * Math.max(0, G - o.P) >= r.PTS).length < spots);
}
async function cxGroupTick__0(env, C, now, dry, out, doPost) { // -> "posted" | "" ; light unless doPost
  const st = JSON.parse((await env.STATE.get("cxg:" + C.id)) || "{}"); st.k = st.k || {}; st.q = st.q || {};
  const today = t2ymdDZ(now), yest = t2ymdDZ(now - 86400000), tom = t2ymdDZ(now + 86400000);
  let evT = await t2Day(env, C.lg, today, 900), evY = await t2Day(env, C.lg, yest, 3600); if (!evT || !evY) { out.push({ id: C.id, skip: "t2day null" }); return ""; }
  if (evT.some((e) => e.ko <= now && !t2Terminal(e))) evT = (await t2Day(env, C.lg, today, 0)) || evT; // 2026-11-16: the t2sb cache can show a finished match as still live (stale while the 17:00Z games were in progress) and block the standings tick all evening — refresh today when anything looks live (same mitigation as table2Tick)
  const ev = [...evY, ...evT], done = ev.filter((e) => e.done);
  if (!done.length) { out.push({ id: C.id, skip: "no done matches" }); return ""; }
  if (ev.some((e) => e.ko <= now && !t2Terminal(e))) { out.push({ id: C.id, skip: "match live" }); return ""; } // a match is live: wait for the matchday
  const lastKO = Math.max(...done.map((e) => e.ko));
  if (now - lastKO < 118 * 60000) { out.push({ id: C.id, skip: "too soon after KO" }); return ""; } // 2026-11-18 (album): was 125 (~10 min after FT) — now ~3 min after FT; ESPN lag mitigated by forcing a fresh standings fetch below; duplicates still impossible (baseline dedupe unchanged)
  const fresh = now - lastKO < 48 * 3600000; // 2026-11-17: was 14h — too narrow for a group stage spanning 3 days (Nations League Nov 16-18); 48h stays timely while letting the final matchday settle
  const S = await cxStandings(env, C, now - lastKO < 130 * 60000); if (S.err) { out.push({ id: C.id, skip: S.err }); return ""; } // 2026-11-18: force a fresh ESPN fetch near round end (the 600s cache can hold pre-final standings)
  if (C.minYear && S.year < C.minYear) return "";
  // 2026-11-18 (album, Momo order "all groups, two images, one post"): album mode when every group has 4 teams and there are 5-12 groups. Ignores arabOnly by design (the /cxone card proved the owner wants the non-Arab groups too); banned/TBD groups still dropped whole. afconq 6+6, afcon/asian 3+3; nations (14 groups) and wcq (6 rows) stay on the chunk path.
  const albumGroups = S.groups.filter((g) => !g.rows.some((r) => isBanned(r.en)) && !g.rows.some((r) => /^TBD$/i.test(r.en)));
  const albumMode = albumGroups.length > 4 && albumGroups.length <= 12 && albumGroups.every((g) => g.rows.length === 4);
  const cards = cxCards(C, S.groups); if (!cards.length && !albumMode) { out.push({ id: C.id, skip: "no cards" }); return ""; }
  let changed = false;
  if (albumMode) { // album branch: TWO 6-group cards in ONE publishAlbum post. Runs before the chunk loop; album comps never fall back to chunks (guarded below). Same gates as chunks: baseline dedupe, 48h fresh, postponed-game guard.
    const akey = albumGroups.map((g) => g.letter).join("");
    const aPs = albumGroups.flatMap((g) => g.rows.map((r) => r.P)), aLo = Math.min(...aPs), aHi = Math.max(...aPs), aLast = st.k[akey] || 0;
    if (aHi <= aLast) out.push({ id: C.id, skip: "album baseline last=" + aLast + " >= hi=" + aHi });
    else if (!fresh) { st.k[akey] = aHi; changed = true; out.push({ id: C.id, skip: "album stale, baselined hi=" + aHi }); }
    else {
      const aLevel = aLo === aHi;
      let aGo = true;
      if (!aLevel) { const evN2 = await t2Day(env, C.lg, tom, 10800); if (!evN2 || evN2.length || now - lastKO < 4 * 3600000) { out.push({ id: C.id, skip: "album tomorrow matches=" + (evN2 ? evN2.length : "null") }); aGo = false; } } // postponed game: same guard as chunks
      if (aGo) {
        if (!doPost) return "ready";
        const aRows = albumGroups.flatMap((g) => g.rows); const aNm = await cxNames(env, aRows);
        if (aNm.err) out.push({ id: C.id, skip: aNm.err });
        else {
          const akk = aLevel ? aHi : Object.entries(aPs.reduce((a, p) => ((a[p] = (a[p] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
          const half = Math.ceil(albumGroups.length / 2), halves = [albumGroups.slice(0, half), albumGroups.slice(half)];
          const aImgs = []; let aStory = "";
          for (const h of halves) { const { IL: hIL, base: hBase } = await cxGroupLayers(env, C, h, akk, now); const hR = await cxChain(env, hBase, hIL, "cxg"); if (hR.err) { out.push({ id: C.id, skip: hR.err }); break; } aImgs.push(hR.card); if (!aStory) aStory = hR.story; }
          if (aImgs.length === 2) {
            const aLines = albumGroups.map((g) => `${g.name}: 🥇 ${g.rows[0].ar} (${t2pts(g.rows[0].PTS)})`).join("\n");
            const aMsg = await resolveCheap(`📊 ترتيب ${C.ar} بعد الجولة ${akk}\n\n${aLines}\n\n#[[${C.ar}]] #الترتيب`, env);
            const aRes = await publishAlbum(env, { key: `cxg:${C.id}:${akk}:${akey}`, images: aImgs, message: aMsg, story: aStory, storyKind: "cxgroup", tier: "R", dry });
            out.push({ id: C.id, kind: "cxgroup_album", groups: akey, round: akk, images: aImgs, ...aRes });
            if (!dry && (aRes.via === "chain" || aRes.via === "make_first_card")) { st.k[akey] = aHi; await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 }); return "posted"; }
          }
        }
      }
    }
    // album skipped (baseline/stale/level/names/render/publish) — qualified cards still run below; chunks do not
  }
  if (!albumMode) for (const grp of cards) {
    const key = grp.map((g) => g.letter).join(""), Ps = grp.flatMap((g) => g.rows.map((r) => r.P)), lo = Math.min(...Ps), hi = Math.max(...Ps), last = st.k[key] || 0;
    if (hi <= last) { out.push({ id: C.id, skip: "baseline last=" + last + " >= hi=" + hi }); continue; }
    if (!fresh) { st.k[key] = hi; changed = true; out.push({ id: C.id, skip: "stale, baselined hi=" + hi }); continue; } // old data (go-live, outage): baseline silently, never post late
    let evN = null; const level = lo === hi;
    if (!level) { evN = await t2Day(env, C.lg, tom, 10800); if (!evN || evN.length || now - lastKO < 4 * 3600000) { out.push({ id: C.id, skip: "tomorrow matches=" + (evN ? evN.length : "null") }); continue; } } // postponed game: post once the matchday is surely over
    if (!doPost) return "ready";
    const rows = grp.flatMap((g) => g.rows); const nm = await cxNames(env, rows); if (nm.err) { out.push({ id: C.id, skip: nm.err }); continue; }
    const kk = level ? hi : Object.entries(Ps.reduce((a, p) => ((a[p] = (a[p] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
    const { IL, base } = await cxGroupLayers(env, C, grp, kk, now);
    const R = await cxChain(env, base, IL, "cxg"); if (R.err) { out.push({ id: C.id, skip: R.err }); return ""; }
    const lines = grp.map((g) => `${g.name}: 🥇 ${g.rows[0].ar} (${t2pts(g.rows[0].PTS)})`).join("\n");
    const msg = await resolveCheap(`📊 ترتيب ${C.ar} بعد الجولة ${kk}\n\n${lines}\n\n#[[${C.ar}]] #الترتيب`, env);
    const ok = await cxPublish(env, "cxgroup", msg, R.card, R.story, dry, out, { id: C.id, groups: key, round: kk });
    if (ok && !dry) { st.k[key] = hi; await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 }); } // 2026-11-17: mark AFTER a successful publish — a failed publish must not poison the baseline (was marked before, so one failure blocked the standings forever)
    return ok ? "posted" : "";
  }
  // qualified cards (one per tick) for Arab teams / popular clubs
  for (const g of cards.flat()) for (const r of cxClinched(C, g)) {
    if (st.q[r.id]) continue;
    const want = C.clubs ? CX_ARAB_CLUBS.has(r.id) || popular(r.en) : CX_ARAB_NT.test(r.en);
    if (!want || isBanned(r.en) || !fresh) { st.q[r.id] = fresh ? "skip" : "old"; changed = true; continue; }
    if (!doPost) return "ready";
    const nm = await cxNames(env, g.rows); if (nm.err) { out.push({ id: C.id, skip: nm.err }); break; }
    const pos = g.rows.findIndex((x) => x.id === r.id) + 1;
        const grows = []; for (const x of g.rows.slice(0, 4)) grows.push({ rank: x.rank, ar: x.ar, crest: await cxCrest(env, x.id, x.logo), pts: x.PTS, P: x.P, me: x.id === r.id });
    const o = { kind: "qual", comp: C.ar, logo: C.logo, round: g.name, W: { ar: r.ar, crest: await cxCrest(env, r.id, r.logo) }, sub: `إلى ${C.qualTo}`,
      group: { tab: g.name, rows: grows, foot: `بعد ${r.P} مباريات · ${r.W} فوز · ${r.D} تعادل · ${r.L} خسارة` } };
    const R = await cxMatchCard(env, o); if (R.err) { out.push({ id: C.id, skip: R.err }); return ""; }
    const msg = await resolveCheap(`✅ رسميًا: ${r.ar} يتأهل إلى ${C.qualTo}\n📊 ${g.name}: ${pos === 1 ? "المتصدر" : "المركز " + pos} برصيد ${t2pts(r.PTS)} بعد ${r.P} مباريات\n\n#[[${C.ar}]] #[[${r.ar}]]`, env);
    const ok = await cxPublish(env, "cxqual", msg, R.card, R.story, dry, out, { id: C.id, team: r.en });
    if (ok && !dry) { st.q[r.id] = "1"; await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 }); } // 2026-11-17: mark AFTER a successful publish (same poison fix as the group card)
    return ok ? "posted" : "";
  }
  if (changed && !dry) await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 });
  return "";
}

// ---------- round cards (open draw) ----------
async function cxWikiBoxes(env, page, ttl = 900) { // footballbox list from a Wikipedia page: [{sec, date, ko, t1, t2, s1, s2, p1, p2, win}]
  const ck = "cxwk:" + t2hash(page); const c = await env.STATE.get(ck, "json"); if (c) return c;
  let w = ""; try { const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&redirects=1&formatversion=2`, WUA)).json(); w = j.parse?.wikitext || ""; } catch { return null; }
  if (!w) { await env.STATE.put(ck, "[]", { expirationTtl: ttl }); return []; }
  const out = []; let sec = "";
  const MON = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
  const clean = (v) => (v || "").replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, "").replace(/\{\{flagicon[^}]*\}\}/gi, "").replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/'''?/g, "").replace(/<[^>]+>/g, "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const lines = w.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^==+\s*([^=]+?)\s*==+\s*$/); if (hm) { sec = hm[1].trim(); continue; }
    if (!/\{\{\s*[Ff]ootball ?box/.test(lines[i])) continue;
    const P = {}; let j = i + 1, depth = 1;
    for (; j < lines.length && depth > 0; j++) { const L = lines[j]; depth += (L.match(/\{\{/g) || []).length - (L.match(/\}\}/g) || []).length; const m = L.match(/^\s*\|\s*([a-z0-9_]+)\s*=\s*(.*)$/i); if (m) P[m[1].toLowerCase()] = m[2]; }
    i = j - 1;
    const dm = clean(P.date).match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/), tm = (P.time || "").match(/(\d{1,2}):(\d{2})/);
    const ko = dm && MON[dm[2].toLowerCase()] != null ? Date.UTC(+dm[3], MON[dm[2].toLowerCase()], +dm[1], tm ? +tm[1] - 1 : 17, tm ? +tm[2] : 0) : 0; // Algeria UTC+1
    const sm = clean(P.score).replace(/[–—−]/g, "-").match(/(\d+)\s*-\s*(\d+)/), pm = clean(P.penaltyscore || P.penalties || "").replace(/[–—−]/g, "-").match(/(\d+)\s*-\s*(\d+)/);
    const t1 = clean(P.team1), t2 = clean(P.team2);
    let win = null; if (sm && t1 && t2 && !/winner|loser|tbd/i.test(t1 + t2)) { if (+sm[1] !== +sm[2]) win = +sm[1] > +sm[2] ? "h" : "a"; else if (pm && +pm[1] !== +pm[2]) win = +pm[1] > +pm[2] ? "h" : "a"; }
    out.push({ sec, ko, t1, t2, s1: sm ? +sm[1] : null, s2: sm ? +sm[2] : null, p1: pm ? +pm[1] : null, p2: pm ? +pm[2] : null, win, id: "w" + t2hash(sec + t1 + t2 + (P.date || "")) });
  }
  await env.STATE.put(ck, JSON.stringify(out), { expirationTtl: ttl });
  return out;
}
async function cxRoundTies(env, C, now) { // -> {slug: [{id, W, L, wl, ll, sc, ko}]} for the competition's tracked rounds (accumulated in KV)
  if (C.src === "wiki") {
    const B = await cxWikiBoxes(env, C.page); if (!B) return null;
    const R = {}; for (const b of B) { if (!C.secs[b.sec] || !b.win) continue; const h = b.win === "h";
      (R[b.sec] = R[b.sec] || []).push({ id: b.id, W: h ? b.t1 : b.t2, L: h ? b.t2 : b.t1, wid: "", lid: "", wl: "", ll: "", sc: `${h ? b.s1 : b.s2}-${h ? b.s2 : b.s1}${b.p1 != null ? `، ترجيح ${Math.max(b.p1, b.p2)}-${Math.min(b.p1, b.p2)}` : ""}`, ko: b.ko }); }
    return R;
  }
  const key = "cxr:" + C.id, acc = JSON.parse((await env.STATE.get(key)) || "{}"); let dirty = false;
  const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  if (!acc._bf) { for (let d = 2; d <= 4; d++) days.unshift(ymd(new Date(now - d * 86400000))); acc._bf = 1; dirty = true; } // one-time backfill
  for (const day of days) for (const e of await cupDay(env, C.lg, day)) {
    if (!C.slugs[e.slug] || !e.win) continue; const list = (acc[e.slug] = acc[e.slug] || []);
    const h = e.win === "h", W = h ? e.home : e.away, L = h ? e.away : e.home; // same tie under its ESPN id and its fm id must not accumulate twice
    if (list.some((x) => x.id === e.id || (cupNorm(x.W) === cupNorm(W) && cupNorm(x.L) === cupNorm(L)))) continue;
    const ws = h ? e.hs : e.as, ls = h ? e.as : e.hs;
    list.push({ id: e.id, W: h ? e.home : e.away, L: h ? e.away : e.home, wid: h ? e.hid : e.aid, lid: h ? e.aid : e.hid, wl: h ? e.hl : e.al, ll: h ? e.al : e.hl,
      sc: `${ws}-${ls}${e.pens ? `، ترجيح ${e.pens}` : ""}`, ko: Date.parse(e.date) }); dirty = true;
  }
  if (dirty) await env.STATE.put(key, JSON.stringify(acc), { expirationTtl: 120 * 86400 });
  return acc;
}
async function cxRoundTick(env, C, now, dry, out, doPost) {
  const R = await cxRoundTies(env, C, now); if (!R) return "";
  const defs = C.src === "wiki" ? C.secs : C.slugs;
  for (const [slug, [need, next]] of Object.entries(defs)) {
    const ties = R[slug] || []; if (!ties.length) continue;
    const pk = `cxrp:${C.id}:${slug}`; if (await env.STATE.get(pk)) continue;
    const lastKO = Math.max(...ties.map((t) => t.ko || 0));
    let pend = 0;
    if (ties.length < need) { // round not complete: post anyway when only 1-2 ties are postponed beyond tomorrow (never wait weeks for a rearranged tie)
      if (ties.length >= need - 2 && now - lastKO > 14 * 3600000) { if (!dry) await env.STATE.put(pk, "old", { expirationTtl: 200 * 86400 }); continue; } // first seen too late (go-live/outage)
      let soon = true;
      if (ties.length >= need - 2 && now - lastKO >= 125 * 60000 && now - lastKO < 14 * 3600000) {
        if (C.src === "wiki") { const B = (await cxWikiBoxes(env, C.page)) || []; soon = B.some((b) => b.sec === slug && !b.win && (!b.ko || Math.abs(b.ko - now) < 36 * 3600000)); }
        else { const E2 = [...(await cupDay(env, C.lg, ymd(new Date(now)))), ...(await cupDay(env, C.lg, ymd(new Date(now + 86400000))))]; soon = E2.some((e) => e.slug === slug && !e.win && e.st !== "post"); }
      }
      if (soon) { await resolveNames(ties.flatMap((t) => ["T" + t.W, "T" + t.L]), env); if (C.src === "wiki") await cxWarmCrests(env, ties); continue; } // warm names/crests while the round is played
      pend = need - ties.length;
    }
    if (now - lastKO > 14 * 3600000) { if (!dry) await env.STATE.put(pk, "old", { expirationTtl: 200 * 86400 }); continue; }
    if (now - lastKO < 125 * 60000) continue;
    if (!doPost) return "ready";
    if (C.src === "wiki" && (await cxWarmCrests(env, ties)) && now - lastKO < 150 * 60000) continue; // badges still being fetched (2 per tick)
    const T = ties.slice(0, need), keys = T.flatMap((t) => ["T" + t.W, "T" + t.L]), RN = await resolveNames(keys, env);
    const unv = keys.filter((k) => !RN.got[k] || /translit/.test(RN.how[k] || ""));
    if (unv.length && now - lastKO < 3 * 3600000) { out.push({ id: C.id, wait: "names not verified yet", n: unv.length }); continue; } // the next ticks keep resolving (5 per tick)
    const names = keys.map((k) => guardText(RN.got[k] || "", true).text);
    if (names.some((x) => !x || /[A-Za-z]|\{\{/.test(x))) { out.push({ id: C.id, skip: "names not ready" }); return ""; }
    const L = CX_ROUNDL[String(need)]; const IL = [];
    IL.push(cxLogoL(C.logo, 112, 968, 104));
    cxTxt(IL, C.ar, 30, "FFD21F", "east", 1080 - 876, 70 - 675);
    const title = `المتأهلون إلى ${next}`; cxTxt(IL, title, cxFit(title, 640, 56, 34), "FFFFFF", "east", 1080 - 876, 140 - 675);
    cxTxt(IL, cxDateTxt(now), 21, "9AA6C8", "west", 50, 168 - 675);
    const x1 = 1040, top = 226, gap = 12;
    for (let i = 0; i < T.length; i++) {
      const c = i % L.cols, r = Math.floor(i / L.cols), cx = x1 - c * (L.cw + gap) - L.cw / 2, cy0 = top + r * (L.ch + gap);
      const crest = C.src === "wiki" ? (await env.STATE.get("crest:w2" + t2hash(T[i].W))) || "" : await cxCrest(env, T[i].wid, T[i].wl);
      const dense = L.rows >= 8;
      IL.push(cxCrestL(crest, dense ? 44 : Math.min(L.crest, 100), cx, cy0 + L.ch * (dense ? 0.335 : 0.32)));
      cxAt(IL, names[2 * i], cxFit(names[2 * i], L.cw - 24, dense ? 22 : L.name, 13), "FFFFFF", cx, cy0 + L.ch * (dense ? 0.645 : 0.64));
      const sub = `على حساب ${names[2 * i + 1]}`; cxAt(IL, sub, cxFit(sub, L.cw - 24, dense ? 14 : L.sub, 10), "9AA6C8", cx, cy0 + L.ch * (dense ? 0.875 : 0.85));
    }
    for (let i = T.length; i < T.length + pend; i++) { const c = i % L.cols, r = Math.floor(i / L.cols), cx = x1 - c * (L.cw + gap) - L.cw / 2, cy0 = top + r * (L.ch + gap);
      IL.push(cxCrestL("", L.rows >= 8 ? 44 : Math.min(L.crest, 100), cx, cy0 + L.ch * (L.rows >= 8 ? 0.335 : 0.32))); cxAt(IL, "مباراة مؤجلة", cxFit("مباراة مؤجلة", L.cw - 24, L.rows >= 8 ? 22 : L.name, 13), "9AA6C8", cx, cy0 + L.ch * (L.rows >= 8 ? 0.645 : 0.64)); }
    const R2 = await cxChain(env, `kahwa_br/cxr_${need}_v2`, IL, "cxr"); if (R2.err) { out.push({ id: C.id, skip: R2.err }); return ""; }
    const lines = T.map((t, i) => `• ${names[2 * i]} على حساب ${names[2 * i + 1]} (${t.sc})`).join("\n");
    const msg = await resolveCheap(`✅ المتأهلون إلى ${next} في ${C.ar}:\n\n${lines}${pend ? `\n⏳ ${pend === 1 ? "مباراة واحدة مؤجلة لم تُلعب بعد" : "مباراتان مؤجلتان لم تُلعبا بعد"}` : ""}\n\n#[[${C.ar}]]`, env);
    if (!dry) await env.STATE.put(pk, "1", { expirationTtl: 200 * 86400 });
    const ok = await cxPublish(env, "cxround", msg, R2.card, R2.story, dry, out, { id: C.id, slug, ties: T.length });
    return ok ? "posted" : "";
  }
  if (C.src === "wiki" && doPost !== null) return await cxWikiKO(env, C, now, dry, out, doPost); // qualified cards for big Algerian clubs + final
  return "";
}
async function cxWarmCrests(env, ties, n = 2) { let k = 0; for (const t of ties) { if (await env.STATE.get("crest:w2" + t2hash(t.W))) continue; if (k++ >= n) return k; await cxFmCrest(env, t.W); } return k > n ? k : 0; } // -> >0 while badges are missing
// Algerian Cup (Wikipedia): qualified card for a big Algerian club (kickoff < 6 h, page lag) and the champion card for the final
async function cxWikiKO(env, C, now, dry, out, doPost) {
  const B = await cxWikiBoxes(env, C.page); if (!B) return "";
  for (const b of B) {
    if (!b.win || !b.ko || !(C.secs[b.sec] || b.sec === C.final)) continue;
    const fin = b.sec === C.final, h = b.win === "h", W = h ? b.t1 : b.t2, L = h ? b.t2 : b.t1;
    if (!fin && !(popular(W) || popular(L))) continue;
    const qk = "cxw:" + b.id; if (await env.STATE.get(qk)) continue;
    if (now - b.ko > 6 * 3600000 || now < b.ko + 100 * 60000) { if (now - b.ko > 6 * 3600000 && !dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); continue; }
    if (!doPost) return "ready";
    return (await cxFinalPost(env, { ...C, round: fin ? "النهائي" : ROUND_AR_WIKI[b.sec] || "" }, b, fin, dry, out, qk)) ? "posted" : "";
  }
  return "";
}
const ROUND_AR_WIKI = { "Round of 64": "دور الـ64", "Round of 32": "دور الـ32", "Round of 16": "ثمن النهائي", "Quarter-finals": "ربع النهائي", "Semi-finals": "نصف النهائي", "Final": "النهائي" };
async function cxFmCrest(env, name) { // FotMob badge for CX cards (champion/qualified), cached by name.
  // 2026-11-20: replaces cxTsdbCrest (TheSportsDB DELETED, owner order — no publication licence).
  // Cache key bumped crest:w -> crest:w2 so stale TSDB badge URLs cached under the old key are never served.
  const k = "crest:w2" + t2hash(name);
  try { const c = await env.STATE.get(k); if (c) return c === "none" ? "" : c; } catch {}
  const fm = await crestFotmob(env, name);
  try { await env.STATE.put(k, fm ? fm.u : "none", { expirationTtl: fm ? 400 * 86400 : 7 * 86400 }); } catch {}
  return fm ? fm.u : "";
}
// b: {t1,t2,s1,s2,p1,p2,win,ko}; champion (fin) or qualified card + caption
async function cxFinalPost(env, C, b, fin, dry, out, qk, crests = {}) {
  const h = b.win === "h", W = h ? b.t1 : b.t2, L = h ? b.t2 : b.t1;
  if (isBanned(W + " " + L) || (C.noSaudi && CX_SAUDI.test(W + " " + L))) { if (!dry) await env.STATE.put(qk, "rule", { expirationTtl: 200 * 86400 }); return false; }
  const nm = (await resolveCheap(`${tr(b.t1)}\n${tr(b.t2)}`, env)).split("\n"); if (nm.length < 2 || nm.some((x) => /[A-Za-z]|\{\{/.test(x))) { out.push({ id: C.id, skip: "names" }); return false; }
  const c1 = crests.h ?? await cxFmCrest(env, b.t1), c2 = crests.a ?? await cxFmCrest(env, b.t2);
  const pens = b.p1 != null && b.p2 != null ? `بركلات الترجيح ${Math.max(b.p1, b.p2)} مقابل ${Math.min(b.p1, b.p2)}` : "";
  const Wa = h ? nm[0] : nm[1], La = h ? nm[1] : nm[0];
  const o = { kind: fin ? "champ" : "qual", comp: C.ar, logo: C.logo, round: C.round || (fin ? "النهائي" : ""), W: { ar: Wa, crest: h ? c1 : c2 }, sub: `على حساب ${La}`,
    H: { ar: nm[0], crest: c1, s: String(b.s1) }, A: { ar: nm[1], crest: c2, s: String(b.s2) }, note: pens,
    box: fin ? { tab: "يتوج باللقب", l1: `${Wa} بطلًا ${cxLil(C.ar)}`, l2: cxDayTxt(new Date(b.ko).toISOString()), l3: "" } : { tab: "الدور القادم", l1: "المنافس القادم يتحدد بالقرعة", l2: "", l3: "" } };
  const R = await cxMatchCard(env, o); if (R.err) { out.push({ id: C.id, skip: R.err }); return false; }
  const so = (v) => (v != null ? ` (${v})` : "");
  const head = fin ? `🏆 ${Wa} يتوج بلقب ${C.ar} على حساب ${La}` : `✅ ${Wa} يتأهل في ${C.ar}${C.round ? ` (${C.round})` : ""} على حساب ${La}`;
  const msg = await resolveCheap(`${head}${pens ? " " + pens : ""}\n\n${nm[0]} ${b.s1}${so(b.p1)}\n${nm[1]} ${b.s2}${so(b.p2)}${pens ? "\n(ركلات الترجيح بين القوسين)" : ""}\n\n${fin ? "" : "🔜 المنافس القادم يتحدد بالقرعة.\n\n"}#[[${C.ar}]] #[[${Wa}]]`, env);
  if (!dry) await env.STATE.put(qk, "1", { expirationTtl: 200 * 86400 });
  const ok = await cxPublish(env, fin ? "champion" : "qualified", msg, R.card, R.story, dry, out, { id: C.id }, fin);
  return ok;
}
// one-match finals outside ESPN (TheSportsDB event / Wikipedia footballbox)
async function cxFinalTick(env, F, now, dry, out, doPost) {
  const qk = "cxf:" + F.id; if (await env.STATE.get(qk)) return "";
  let b = null, crests = {};
  if (F.src === "tsdb") {
    let e = null; try { const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/lookupevent.php?id=${F.ev}`, EH); if (r.status === 429) return ""; e = (await r.json()).events?.[0]; } catch { return ""; }
    if (!e) return "";
    const ko = Date.parse((e.strTimestamp || `${e.dateEvent}T${e.strTime}`) + "Z");
    if (!(now > ko + 105 * 60000)) return "";
    if (now - ko > 5 * 3600000) { if (!dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); return ""; }
    if (!/^(FT|AET|PEN|AP|Match Finished)/i.test(e.strStatus || "") || e.intHomeScore == null || e.intHomeScore === "") return "";
    b = { t1: e.strHomeTeam, t2: e.strAwayTeam, s1: +e.intHomeScore, s2: +e.intAwayScore, p1: null, p2: null, ko, win: +e.intHomeScore > +e.intAwayScore ? "h" : +e.intHomeScore < +e.intAwayScore ? "a" : null };
    crests = { h: e.strHomeTeamBadge || "", a: e.strAwayTeamBadge || "" };
    if (!b.win && F.wiki) { const W = await cxWikiBoxes(env, F.wiki, 600); const x = (W || []).find((y) => y.win && y.p1 != null); if (x && teamKey(x.t1).k === teamKey(b.t1).k && x.s1 === b.s1 && x.s2 === b.s2) { b.p1 = x.p1; b.p2 = x.p2; b.win = x.win; } }
    if (!b.win) return ""; // draw without a reliable shootout result: never guess the winner (retries until KO+5h)
  } else {
    const B = await cxWikiBoxes(env, F.page, 600); if (!B) return "";
    b = B.filter((x) => !F.sec || x.sec === F.sec).find((x) => x.win && x.ko && x.ko < now); if (!b) return "";
    if (now - b.ko > 6 * 3600000) { if (!dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); return ""; }
    if (now < b.ko + 105 * 60000) return "";
  }
  if (!doPost) return "ready";
  return (await cxFinalPost(env, F, b, true, dry, out, qk, crests)) ? "posted" : "";
}

function cxSetBudget(n) { NM_BUDGET = n; } // tests only
// cupRun card (qualified / champion) — rendered from a queued job (see cupRun) in the cups slot
async function cxCupJob__0(env, j, dry, out) {
  const { C, e, W, L, wid, rAr, fin, rnd, howC, nx, msg } = j;
  if (!dry && Date.now() - Date.parse(e.date) > 5 * 3600000) { out.push({ kind: "", skip: "queued card too old", id: e.id }); return; }
  const mq = (x) => String(x || "").replace(/^(\d+)-(\d+)$/, "$1 مقابل $2");
  const nm = (await resolveCheap(`${tr(W)}\n${tr(L)}\n${nx && nx.opp ? (nx.home ? `${tr(W)} × ${tr(nx.opp)}` : `${tr(nx.opp)} × ${tr(W)}`) : ""}\n${tr(e.home)}\n${tr(e.away)}`, env)).split("\n");
  const hl = (await cxCrest(env, e.hid, e.hl)) || (await cxFmCrest(env, e.home)), al = (await cxCrest(env, e.aid, e.al)) || (await cxFmCrest(env, e.away)), wl = e.win === "h" ? hl : al;
  const noteC = e.pens ? `بركلات الترجيح ${mq(e.pens)}${e.agg ? ` · مجموع المباراتين ${mq(e.agg)}` : ""}` : e.ag ? `بقاعدة الهدف خارج الديار · ${mq(e.agg)}` : e.agg ? `مجموع المباراتين ${mq(e.agg)}` : "";
  const box = fin ? { tab: "يتوج باللقب", l1: `${nm[0]} بطلًا ${cxLil(C.ar)}`, l2: cxDayTxt(e.date), l3: "" }
    : nm[2] ? { tab: "المباراة القادمة", l1: nm[2], l2: cxDayTxt(nx.date), l3: "", t3: { dz: hhmm(nx.date, 1), g: hhmm(nx.date, 0), k: hhmm(nx.date, 3) } }
    : nx && nx.banned ? { tab: "الدور القادم", l1: "إلى الدور القادم", l2: "", l3: "" } : { tab: "الدور القادم", l1: C.nx || "المنافس القادم يتحدد بالقرعة", l2: "", l3: "" };
  const V2 = await cxMatchCard(env, { kind: fin ? "champ" : "qual", comp: C.ar, logo: C.logo, round: rAr, W: { ar: nm[0], crest: wl }, sub: `على حساب ${nm[1]}`,
    H: { ar: nm[3], crest: hl, s: String(e.hs) }, A: { ar: nm[4], crest: al, s: String(e.as) }, note: noteC, box });
  let img = V2.card, story = V2.story;
  if (V2.err) { // old base as fallback
    const IL = []; xl(IL, `${C.ar}${rnd}`, csz(`${C.ar}${rnd}`, 1500, 40), "FFFFFF", "north", 0, 212);
    if ((CAF_LG.has(C.k) || CAF_LOGO_KEYS.has(C.logo)) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[C.k] || C.logo, 110, "north", 0, 34));
    xl(IL, nm[0], csz(nm[0], 900, 76), "FFD400", "north", 0, 330); xl(IL, `على حساب ${nm[1]}`, 40, "FFFFFF", "north", 0, 440);
    if (howC) xl(IL, howC, csz(howC, 940, 36), "FFFFFF", "north", 0, 505);
    if (nm[2]) { xl(IL, "المباراة القادمة", 38, "FFD400", "north", 0, 620); xl(IL, nm[2], csz(nm[2], 900, 46), "FFFFFF", "north", 0, 680);
      xl(IL, `غرينتش ${hhmm(nx.date, 0)}`, 40, "FFD400", "north", 0, 752); xl(IL, `الجزائر ${hhmm(nx.date, 1)}`, 26, "DDE2F0", "north", 300, 762); xl(IL, `السعودية ${hhmm(nx.date, 3)}`, 26, "DDE2F0", "north", -300, 762); }
    else if (fin) xl(IL, "يتوج باللقب", 52, "FFD400", "north", 0, 640);
    else xl(IL, C.nx || "المنافس القادم يتحدد بالقرعة", 40, "FFD400", "north", 0, 640);
    img = await xurlBig(fin ? "br/champ_v1" : "qual", IL); story = dry ? "" : "@card";
  }
  await cxPublish(env, fin ? "champion" : "qualified", msg, img, story, dry, out, { lg: C.k, v2: !V2.err }, fin);
}
// ---------- scheduler ----------
function cxComps(env, d) { // competitions whose window includes Algiers date d (or the day before, for after-midnight posts)
  const y = cxDZ(Date.parse(d + "T12:00:00Z") - 86400000), act = (w) => cxIn(w, d) || cxIn(w, y);
  return [
    ...CX_GROUPS.filter((C) => !cxOff(env, C.id) && cxFlag(env, C.flag) && (C.auto ? d >= C.auto : act(C.win))).map((C) => ({ t: "g", C })),
    ...CX_ROUNDS.filter((C) => !cxOff(env, C.id) && act(C.win)).map((C) => ({ t: "r", C })),
    ...CX_FINALS.filter((C) => !cxOff(env, C.id) && act(C.win)).map((C) => ({ t: "f", C })),
  ];
}
async function cxActive(env, now) { // -> list of comps with matches yesterday/today/tomorrow (computed every 6 h, ~2 subrequests per comp)
  const bucket = Math.floor((now + 3600000) / 21600000), k = "cxact:" + bucket, c = await env.STATE.get(k, "json"); if (c) return { list: c, fresh: false };
  const d = cxDZ(now), list = [], comps = cxComps(env, d);
  for (const x of comps) {
    if (x.t === "g") {
      if (x.C.auto) { const S = await cxStandings(env, x.C); if (S.err || S.year < (x.C.minYear || 0) || !S.groups.some((g) => g.rows.some((r) => r.P > 0))) continue; }
      const a = await t2Day(env, x.C.lg, t2ymdDZ(now), 900), b = await t2Day(env, x.C.lg, t2ymdDZ(now - 86400000), 3600);
      if ((a && a.length) || (b && b.length)) list.push(x.C.id);
    } else if (x.t === "r") {
      if (x.C.src === "wiki") { const B = await cxWikiBoxes(env, x.C.page, 3600); if (B && B.some((b) => b.ko && Math.abs(b.ko - now) < 2 * 86400000)) list.push(x.C.id); }
      else { const a = await cupDay(env, x.C.lg, ymd(new Date(now))), b = await cupDay(env, x.C.lg, ymd(new Date(now - 86400000))); if (a.length || b.length) list.push(x.C.id); }
    } else list.push(x.C.id);
  }
  await env.STATE.put(k, JSON.stringify(list), { expirationTtl: 22000 });
  return { list, fresh: comps.length > 0 }; // fresh = this call used subrequests
}
// one tick: returns {ran:false} when nothing is active (the caller then runs the normal yt/lineup/cups slot)
async function cupsTick(env, o = {}) {
  const now = o.now || Date.now(), dry = !!o.dry || env.ENABLED2 !== "true", out = [];
  if (env.CUPS_X === "false") return { ran: false, out };
  { const Q = JSON.parse((await env.STATE.get("cxq")) || "[]"); // queued cupRun cards first (one per tick)
    if (Q.length && !o.only) { const j = Q.shift(); await env.STATE.put("cxq", JSON.stringify(Q), { expirationTtl: 86400 }); // removed before publishing: never a duplicate
      try { await cxCupJob(env, j, dry, out); } catch (err) { out.push({ skip: "cup job error " + String(err).slice(0, 80) }); } return { ran: true, out }; } }
  const A = o.only ? { list: [o.only], fresh: false } : await cxActive(env, now);
  if (!A.list.length || A.fresh) return { ran: A.fresh, out }; // a fresh compute used subrequests: work starts next tick (own budget)
  if (!o.force) { if (await env.STATE.get("cxlock")) return { ran: true, out: [{ skip: "locked" }] }; await env.STATE.put("cxlock", "1", { expirationTtl: 240 }); }
  try {
    const all = cxComps(env, cxDZ(now)).filter((x) => A.list.includes(x.C.id)), rot = Math.floor(now / 900000) % Math.max(1, all.length);
    const order = [...all.slice(rot), ...all.slice(0, rot)];
    for (const x of order) { // first competition with something ready posts; the others only accumulate (light)
      const fn = x.t === "g" ? cxGroupTick : x.t === "r" ? cxRoundTick : cxFinalTick;
      const r = await fn(env, x.C, now, dry, out, true);
      if (r === "posted") break;
    }
    if (!out.some((x) => x.kind)) { // nothing posted: prepare crests for the coming matchdays (TheSportsDB, max 3 per tick)
      for (const x of order.filter((y) => y.t === "g" && y.C.clubs)) { const S = await cxStandings(env, x.C); if (!S.err) await cxCrestPrep(env, S.groups.flatMap((g) => g.rows), 3); break; }
    }
  } finally { if (!o.force) await env.STATE.delete("cxlock"); }
  return { ran: true, out };
}
// daily 10:00 UTC: crest prep for clubs of CAF group stages starting within 5 days (draw groups appear on ESPN after the draw)
async function cxPrep(env, now = Date.now()) {
  const d5 = cxDZ(now + 5 * 86400000);
  for (const C of CX_GROUPS.filter((c) => c.clubs && !cxOff(env, c.id) && (cxIn(c.win, d5) || cxIn(c.win, cxDZ(now))))) {
    const S = await cxStandings(env, C); if (S.err || !S.groups.length) continue;
    const rows = S.groups.flatMap((g) => g.rows); await cxCrestPrep(env, rows, 4); await cxNames(env, rows, true); break;
  }
}

// ===== Daily calendar v1 (2026-10-27 ~23:00 CET, user "اجل كل شيء اوتوماتيكي") =====
// - ALBUMS: bufferPost(image = [urls]) publishes ONE multi-image Facebook post through the normal chain
//   (Buffer/Zernio/WoopSocial/ShapelessAI/Hermoso accept several images; Make = first card only, last).
// - POST /album {key, images[], message, story?, storyKind?, tier?, dry?}  (x-kahwa-key = QUOTA_KEY) — used by the gateway
//   (cup round albums, spotlight card) and internally (league after-round album = table v2 + scorers).
// - After a league round: table v2 + top scorers = ONE album (ROUND_ALBUM=true). 00:30-10:30 Algiers -> held to 10:30 (was 09:40 until 2026-10-28, best-times).
// - TOP kickoff card used to be dropped when that match's lineup card was published (KO_MERGE=true) — REMOVED 2026-11-14 by owner order: kickoff posts even after the lineup card.
// - Daily feed cap tiers (FB_CAP=50): A never dropped (TOP FT) · R reserved (videos, albums, spotlight) < 50 · B (TOP kickoff/lineup,
//   cup cards) < 33 · C (others) < 30 · D (second-tier lineups) < 30, and < 27 before 21:00 Algiers.
// Switches (meta vars): ROUND_ALBUM, KO_MERGE, CAL_ALBUM (the /album endpoint), CAP_TIERS. Each "false" = previous behaviour.
let CAP_TIER = "";
const dzHM = (ms = Date.now()) => { const d = new Date(ms + 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); }; // Algiers minutes of day (UTC+1, no DST)
function capAllowed(env, tier, n, exempt) {
  const FB = parseInt(env.FB_CAP || "35"), C = parseInt(env.DAILY_CAP || "30");
  if (env.CAP_TIERS === "false") return exempt || n < C;
  if (tier === "A") return true;
  if (exempt && tier === "B") return true; // 2026-11-17 (radical, day-cap freeze at n=36): TOP kickoff/lineup EXEMPT, as the volume rules promise (2026-10-26) — the old code ignored exempt for tier B, so a big matchday froze every TOP KO/lineup from mid-afternoon
  if (tier === "R") return n < FB;
  if (tier === "B" || (exempt && !tier)) return n < FB - 2;
  if (tier === "D") return n < C && (dzHM() >= 21 * 60 || n < C - 3);
  return n < C;
}
const asList = (image) => (Array.isArray(image) ? image.filter(Boolean) : image ? [image] : []);
const THREE_CLOCK_RE = /(?<![\d:])\d{1,2}:\d{2}(?![\d:])/;
function threeClockOk(msg) { return !THREE_CLOCK_RE.test(String(msg || "")) || (/غرينتش/.test(msg) && /السعودية/.test(msg) && /الجزائر/.test(msg)); }

// ----- album publishing (one feed post) -----
async function publishAlbum(env, o) { // o: {key, images[], message, story?, storyKind?, tier?, dry?} -> {via, provider?, story?}
  const images = asList(o.images).slice(0, 10);
  if (!images.length || images.some((u) => !/^https:\/\/res\.cloudinary\.com\//.test(u))) return { via: "bad_images" };
  let msg = tagify(String(o.message || ""));
  if (isBanned(msg)) return { via: "banned" };
  if (!threeClockOk(msg)) { await guardLog(env, "three_clock_missing", msg, ["album"]); return { via: "three_clock_missing" }; }
  const ak = "alb:" + String(o.key || (await sha16(images.join("|")))).slice(0, 120);
  if (o.dry) return { via: "dry", key: ak, n: images.length, message: msg };
  if (!(await claimOnce(env, ak, 30 * 86400, "pending:" + Date.now()))) return { via: "dup", key: ak };
  CAP_TIER = o.tier || "R";
  const capOk = await dayCap(env, false); CAP_TIER = "";
  if (!capOk) { await unclaim(env, ak); return { via: "cap" }; }
  let via = "", provider = "";
  const bp = await bufferPost(env, msg, images.length === 1 ? images[0] : images);
  if (bp === true) { via = "chain"; provider = LAST_VIA; }
  else if (bp) via = String(bp); // guard_block / dup_block / quota_skip: nothing (new) went out, no Make
  else if (env.MAKE_WEBHOOK3) { // Make = feed photo only: first card (never N separate posts)
    const mon = "count2:" + new Date().toISOString().slice(0, 7), c = parseInt((await env.STATE.get(mon)) || "0");
    if (c < parseInt(env.MONTHLY_CAP2 || "450")) {
      await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
      const r = await fetch(env.MAKE_WEBHOOK3, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: "", image: images[0] }) }).catch(() => null);
      via = r && r.ok ? "make_first_card" : "fail"; provider = "make";
    } else via = "fail";
  } else via = "fail";
  const out = via === "chain" || via === "make_first_card";
  if (out) { await claimSet(env, ak, provider || via); fpNote(o.storyKind === "table2" ? "round_album" : o.storyKind === "spotlight" ? "spotlight" : "calalbum", ak); }
  else { await capUndo(env); if (via === "fail" || via === "guard_block") await unclaim(env, ak); } // nothing went out: daily-cap slot back
  let st = null;
  if (out && o.story && env.STORY_PLAN !== "false") { try { st = await postStory(env, { kind: o.storyKind || "album", key: "alb:" + (await sha16(o.story)) }, msg.split("\n")[0], "", o.story); } catch (e) { st = { err: String(e).slice(0, 120) }; } }
  await env.STATE.put("alblast", JSON.stringify({ t: new Date().toISOString(), key: ak, via, provider, n: images.length, story: st && (st.ok ? "ok" : st.why || st.via || "no") }), { expirationTtl: 30 * 86400 });
  return { via, provider, key: ak, story: st };
}
async function claimSet(env, key, v) { try { await quotaDO(env, { op: "kc_put", k: key, v: String(v), ttl: 30 * 86400 }); } catch {} }

// ----- after-round album queue (held 00:30-10:30 Algiers, or deferred when the tick's subrequest budget is used up) -----
const HOLD_TO = 10 * 60 + 30; // Algiers minutes: overnight after-round albums wait for 10:30 (morning reel 09:00 gets ~90 min alone; was 09:40)
function holdUntil(now = Date.now(), to = HOLD_TO) { // Algiers 00:30-10:30 -> 10:30 that morning (ms); else 0
  const m = dzHM(now); if (m < 30 || m >= to) return 0;
  const d = new Date(now + 3600000); d.setUTCHours(Math.floor(to / 60), to % 60, 0, 0); return d.getTime() - 3600000;
}
async function albQueue(env, item) { const q = JSON.parse((await env.STATE.get("albq")) || "[]"); if (!q.some((x) => x.key === item.key)) q.push(item); await env.STATE.put("albq", JSON.stringify(q.slice(-12)), { expirationTtl: 3 * 86400 }); }
async function albDrain(env, now = Date.now(), dry = false) { // at most one due album per call
  const q = JSON.parse((await env.STATE.get("albq")) || "[]"); if (!q.length) return null;
  const i = q.findIndex((x) => (x.due || 0) <= now); if (i < 0) return null;
  const it = q[i]; q.splice(i, 1); if (!dry) await env.STATE.put("albq", JSON.stringify(q), { expirationTtl: 3 * 86400 });
  if (now - (it.made || now) > 14 * 3600000) return { key: it.key, skip: "stale (>14h)" };
  if (it.scorersLg && !it.images[1]) { const S = await scorersCapture(env, it.scorersLg); if (S) { it.images.push(S.image); it.message = it.message.replace("\n\n#", `\n${S.lead}\n\n#`); } }
  return { key: it.key, ...(await publishAlbum(env, { key: it.key, images: it.images, message: it.message, story: it.story, storyKind: "table2", tier: "R", dry })) };
}
let SC_CAPTURE = null;
async function scorersCapture(env, lg) { // renders the scorers card without posting -> {image, lead, msg} | null
  const C = T2_COMPS.find((c) => c.lg === lg); if (!C || !LG_LOGO[lg]) return null;
  SC_CAPTURE = {}; try { await scorersCard(env, { k: C.lg, ar: C.ar }, true, []); } catch {} const r = SC_CAPTURE.res || null; SC_CAPTURE = null; return r;
}
// table v2 "round" post replaced by an album (table + scorers); returns true when queued/published
async function t2RoundAlbum(env, C, T, kind, dry, out, why, F, now) {
  if (EMERALD_ON(env)) { // 2026-11-24 end-round card: the table body is rendered by POST /render-table and composited over the static emerald end-round base (emeraldEndroundCard). On ANY failure the card fails LOUDLY (guardLog emerald_endround_fail + text-only post) — NEVER the legacy table card. History marked (album: 0), no album queued, no story.
    let msg = await resolveCheap(t2Caption(C, T, kind), env);
    if (isBanned(msg)) { out.push({ lg: C.lg, skip: "banned" }); return false; }
    let image = "";
    try {
      image = await emeraldEndroundCard(env, { lg: C.lg, lgAr: C.ar, zone: "", rnd: T.n, payload: await endroundPayloadFromT2(env, C, T) });
      if (!dry) { image = await firstGoodImage([image]); if (!image) throw new Error("firstGoodImage-empty"); }
    } catch (e) { await guardLog(env, "emerald_endround_fail", msg, [C.lg, kind, "round " + T.n, String(e && e.message || e).slice(0, 80)]); image = ""; }
    const n0 = out.length;
    FP_SUB = kind + ":" + C.lg; try { await send2(env, "table2", msg, dry, out, image); } finally { FP_SUB = ""; }
    if (out.length === n0) { out.push({ lg: C.lg, kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
    Object.assign(out[out.length - 1], { lg: C.lg, kind: "round_album", why, emerald_endround: image ? "card" : "text-only", message: msg });
    if (!dry) {
      const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind, album: 0 });
      await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
      await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
    }
    return true;
  }
  const R = await t2Render(env, C, T, kind);
  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  let msg = await resolveCheap(t2Caption(C, T, kind), env);
  if (isBanned(msg)) { out.push({ lg: C.lg, skip: "banned" }); return false; }
  const key = `t2r:${C.lg}:${T.n}:${String(T.sig || "").slice(0, 24)}`;
  const item = { key, images: [R.card], message: msg, story: R.story, made: now, due: holdUntil(now), scorersLg: LG_LOGO[C.lg] ? C.lg : "" };
  // mark the table as posted BEFORE publishing (a crash can lose a post, never duplicate it)
  if (!dry) {
    const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind, album: 1 });
    await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
    await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
  }
  if (item.due || (F && F.fetched > 4) || dry) { // held to 10:30, or no subrequest budget left for scorers + publishing in this tick
    if (!dry) await albQueue(env, item);
    out.push({ lg: C.lg, kind: "round_album", queued: true, due: item.due ? new Date(item.due).toISOString() : "next tick", why, card: R.card, story: R.story, message: msg });
    return true;
  }
  const S = item.scorersLg ? await scorersCapture(env, C.lg) : null;
  if (S) { item.images.push(S.image); item.message = msg.replace("\n\n#", `\n${S.lead}\n\n#`); }
  const res = await publishAlbum(env, { key, images: item.images, message: item.message, story: R.story, storyKind: "table2", tier: "R" });
  out.push({ lg: C.lg, kind: "round_album", why, images: item.images, message: item.message, ...res });
  return true;
}
// lineup published for a match -> its kickoff card is not needed (TOP matches)
const luKey = (a, b) => "luk:" + [a, b].map((x) => teamLookup(x) || teamKey(x).k).sort().join("|");

// ===================== FEED SPLIT (2026-11-22, structural cure for the FT-miss class) =====================
// Radical fix, Momo 01:24 CET 22 Nov ("must NEVER happen again") + 01:41 CET (fateful):
// the per-minute chain shared ONE 50-subrequest budget in ONE invocation, so a busy
// feed starved the posting chain (and vice versa) and the FT died silently.
// The feed loop now runs in ITS OWN invocation with a FRESH 50-fetch budget:
//   scheduled tick -> self-fetch GET /?job=feed (QUOTA_KEY) -> feedJob() -> run()
//   on ANY failure of the self-fetch -> inline run(env) (the old path, unchanged)
//   feed:lastrun (KV) is written on every successful feed completion (split OR
//   inline) — the watchdog below treats a stale lastrun as a silent feed failure
//   and forces the inline run next tick, loudly.
// Transport (corrected 2026-11-22 01:52 CET, Stage 1.5): the URL self-fetch
// is DEAD — global fetch() to this worker's own workers.dev URL returns
// HTTP 404, proven live 3x (probe=self, two independent runs). The docs'
// same-zone rule applies to self-fetches too. PRIMARY transport is now a
// SERVICE BINDING to self (wrangler.toml [[services]] FEED_SELF -> service
// kahwa-goalbot; the binding is the docs-blessed self-reference pattern and
// runs on the same thread with zero overhead and its own 50-subrequest
// budget). The URL fetch stays as a FALLBACK for environments without the
// binding. probe=self reports via:"binding"|"url" so the live transport is
// visible. The endpoint, fallback and watchdog are transport-agnostic.
// Safety: the split changes WHERE run() executes, never WHAT it does — the
// same run(), the same claims (evK/evgK via the shared QuotaDO + KV), the
// same high-water marks. A second concurrent feed run can only hit dup_event
// (claims are atomic); it can never double-post. The tick lock still
// serializes the scheduled chain; the feed invocation needs no lock (it is
// the scheduled tick's child, dispatched once per tick).
const FEED_SPLIT_STALE_MS = 150000; // lastrun older than this = split path silent-broken
const FEED_SPLIT_TIMEOUT_MS = 100000; // self-fetch timeout; a busy-evening feed can take ~60 s+ (run__0 has a 45 s scorers sleep); cron duration limit is 15 min, so the await is safe
const FEED_WDLOG_THROTTLE_MS = 600000; // watchdog stale log at most once per 10 min
function feedSelfUrl(env) { // THIS worker's own public URL only — never LIVE_URL (the monobb copy: fetching its feed would post from the wrong worker). Null = transport unavailable -> inline.
  const u = String((env && env.SELF_URL) || "").trim().replace(/\/+$/, "");
  return u || null;
}
function feedHasTransport(env) { // true when EITHER transport exists (binding or URL). Used by feedSplitTick's fail-closed pre-check.
  return !!(env && ((env.FEED_SELF && typeof env.FEED_SELF.fetch === "function") || feedSelfUrl(env)));
}
async function feedCallSelf(env, path, timeoutMs) { // transport: service binding to self first (docs-blessed self-reference, internal subrequest budget), URL fetch to SELF_URL as fallback. Returns { res, via: "binding"|"url" }. Throws when no transport exists or the call fails.
  const key = (env && env.QUOTA_KEY || "").trim();
  if (env && env.FEED_SELF && typeof env.FEED_SELF.fetch === "function") {
    return { res: await env.FEED_SELF.fetch(new Request("https://feed-self" + path, { signal: AbortSignal.timeout(timeoutMs || FEED_SPLIT_TIMEOUT_MS), headers: { "x-kahwa-key": key } })), via: "binding" };
  }
  const url = feedSelfUrl(env);
  if (!url) throw new Error("no feed transport (no FEED_SELF binding, no SELF_URL)");
  return { res: await fetch(url + path, { signal: AbortSignal.timeout(timeoutMs || FEED_SPLIT_TIMEOUT_MS), headers: { "x-kahwa-key": key } }), via: "url" };
}
function feedAuthOk(req, env) { // QUOTA_KEY gate for /?job=feed (same pattern as /manual): X-Kahwa-Key header or k= param
  if (!env || !env.QUOTA_KEY) return false;
  const q = new URL(req.url).searchParams;
  return (q.get("k") || req.headers.get("x-kahwa-key")) === env.QUOTA_KEY.trim();
}
function feedWatchdogStale(lastrun, now = Date.now()) { // true = split path has not completed a feed recently. null (never ran) = bootstrap: try the split, do NOT force inline.
  if (!lastrun) return false;
  const t = Date.parse(lastrun);
  return isNaN(t) ? false : (now - t > FEED_SPLIT_STALE_MS);
}
async function feedWriteLastrun(env) { try { await env.STATE.put("feed:lastrun", new Date().toISOString(), { expirationTtl: 86400 }); } catch {} }
async function feedJob(env, opts = {}) { // the /?job=feed endpoint body. dry: read-only preview (no posts, no HWM writes, no lastrun). probe:"self": transport probe — self-fetch a DRY feed job and report whether this worker can fetch itself.
  const t0 = Date.now(), dry = !!opts.dry;
  try {
    if (opts.probe === "self") {
      let res, via;
      try { ({ res, via } = await feedCallSelf(env, "/?job=feed&dry=1", 30000)); } catch (e) { return { ok: false, probe: "self", via: "none", err: String(e && e.message || e).slice(0, 120) }; }
      const j = await res.json().catch(() => null);
      const shapeOk = !!(j && typeof j === "object" && !Array.isArray(j) && j.ok === true && j.dry === true); // an old build without the endpoint returns the run() ARRAY — that is NOT this worker's feed job
      return { ok: res.ok && shapeOk, probe: "self", via, http: res.status, calleeShapeOk: shapeOk, callee: j && typeof j === "object" && !Array.isArray(j) ? { ok: j.ok, dry: j.dry, posted: j.posted } : (Array.isArray(j) ? "array (old build)" : null) };
    }
    const out = await run(env, dry);
    if (!dry) { await feedWriteLastrun(env); await guardLog(env, "feed_job_ok", "feed loop ran in its own invocation", ["posted=" + out.length, "ms=" + (Date.now() - t0)]); await kvFlush(env).catch(() => null); } // GUARD-LOG RESTORE (2026-11-24): flush INLINE, awaited, before the response is built — the child's ctx.waitUntil flush (GOALBOT.fetch) is not guaranteed once the calling scheduled tick ends (service-binding lifecycle), so the feed invocation's own lines must be durable before it returns. Same 1 get + 1 putBatched as the waitUntil flush it replaces; no new KV writes.
    return { ok: true, dry, posted: out.length, ms: Date.now() - t0 };
  } catch (e) {
    await guardLog(env, "feed_job_err", String(e && e.message || e).slice(0, 120), [dry ? "dry" : "live"]);
    if (!dry) await kvFlush(env).catch(() => null); // same inline flush on the error path (live only; dry runs log nothing durable)
    return { ok: false, dry, err: String(e && e.message || e).slice(0, 200) };
  }
}
async function feedSplitTick(env) { // scheduled-side: run the feed in its own invocation; NEVER inline on a split failure (2026-11-25 subrequest-budget fix). A stale lastrun still ATTEMPTS the split (the callee may be healthy even though it has not completed recently); on any split failure the tick is SKIPPED — the feed HWM does not advance, events are picked up later inside the 30-min MAX_AGE window, and mustCover (FotMob-first) still posts goals/FTs in the meantime. The inline run inside the loaded scheduled invocation is the proven budget bomb (2026-11-25 05:53Z: feed_inline_err "Too many subrequests"; 2026-11-24 23:06Z, same). The only inline path left is no-transport (no FEED_SELF binding and no SELF_URL): there the inline run IS the feed. Returns "split" | "skipped" | "inline-nouserlf" (+ "-err" when the inline run itself throws).
  const t0 = Date.now();
  let lastrun = null;
  try { lastrun = await env.STATE.get("feed:lastrun"); } catch {}
  if (feedWatchdogStale(lastrun)) { // watchdog: split path silent-broken — loud log (throttled). The split is still attempted below; a skip leaves lastrun stale, so the next tick retries the split.
    try {
      const lastWd = parseInt((await env.STATE.get("feed:wdlog")) || "0");
      if (Date.now() - lastWd > FEED_WDLOG_THROTTLE_MS) { await env.STATE.put("feed:wdlog", String(Date.now()), { expirationTtl: 86400 }); await guardLog(env, "feed_watchdog_stale", "feed:lastrun age " + Math.round((Date.now() - Date.parse(lastrun)) / 1000) + "s — split path silent-broken, attempting split (no inline fallback)", ["lastrun=" + lastrun]); }
    } catch {}
  }
  if (!feedHasTransport(env)) { // no transport at all — fail closed to inline (never fetch another copy's feed)
    try { await run(env, false); } catch (e) { await guardLog(env, "feed_inline_err", String(e && e.message || e).slice(0, 120), []); return "inline-nouserlf-err"; }
    await feedWriteLastrun(env);
    await guardLog(env, "feed_inline_fallback", "no feed transport — inline feed", []);
    return "inline-nouserlf";
  }
  try {
    const { res: r, via } = await feedCallSelf(env, "/?job=feed", FEED_SPLIT_TIMEOUT_MS);
    const j = await r.json().catch(() => null);
    if (r.ok && j && j.ok === true) { await guardLog(env, "feed_split_ok", "feed ran in its own invocation", ["via=" + via, "posted=" + j.posted, "ms=" + (j.ms != null ? j.ms : (Date.now() - t0))]); return "split"; }
    throw new Error("feed job http " + r.status + " ok=" + (j && j.ok));
  } catch (e) {
    await guardLog(env, "feed_split_fail", String(e && e.message || e).slice(0, 120), ["skipping this tick — no inline fallback"]);
    await guardLog(env, "feed_split_skip", "feed skipped this tick — split failed, HWM held, next tick retries the split", ["ms=" + (Date.now() - t0)]);
    return "skipped";
  }
}

const GOALBOT = {
  async scheduled(event, env0, ctx0) {
    const env = wrapState(env0), ctx = { waitUntil: (p) => ctx0.waitUntil(Promise.resolve(p).catch(() => null).finally(() => kvFlush(env))) }; // DO state store + KV op counter
    await tagsLoad(env).catch(() => null); // hashtag dictionary v2
    const c = event.cron; NM_BUDGET = 5; CLAIM_CRIT = false; CAF_EMB_ON = env0.CAF_MARKS !== "false"; CAF_FORCE_EMB = env0.CAF_EMBLEM === "true";
    const tU = new Date(event.scheduledTime), mU = tU.getUTCMinutes(), hU = tU.getUTCHours();
    const m5 = mU % 5 === 0; // 2026-11-10: single "* * * * *" trigger (goalbot consolidated move, Option A) — route by wall-clock time, not by cron string; old cron-string checks kept as OR-fallbacks only
    const daily = c === "0 6,8,9,10 * * *" || (mU === 0 && (hU === 6 || hU === 8 || hU === 9 || hU === 10)); // daily first: 06:00 fixtures, 08:00 NBA summary, 09:00 standings+bracket, 10:00 on-this-day+cxPrep
    ctx.waitUntil(foEvaluate(env).catch(() => null)); // failover liveness check on every tick (tffh copy only; shadow mode logs WOULD POST, armed mode posts via foPost)
    if (c === "0 6 * * *" || (daily && hU === 6)) { ctx.waitUntil((async () => { await fixturesRun(env); await mappingHealthTick(env); await phantomAudit(env); })()); return; } // DESIGN §7.2: the phantom audit runs on the existing 06:00 tick (no new cron slot — cron triggers are at 5/5 free)
    if (c === "0 9 * * *" || (daily && hU === 9)) { ctx.waitUntil(standingsRun(env).then(() => bracketRun(env))); return; }
    if (daily && hU === 8) { ctx.waitUntil(nbaSummaryTick(env).then(async (out) => { const r = (out || [])[0] || {}; await guardLog(env, "nba_summary", r.posted ? `posted ${r.games} games via ${r.via}` : `skip=${r.skip || "?"}`, [r.day || ""]); }).catch(() => null)); return; } // NBA nightly summary 09:00 CET (08:00 UTC) — regular season + Round 1 only; 0 games = no post. 2026-11-25: the tick outcome is guard-logged (one nba_summary line/day) — before this fix the branch swallowed the result, so the 25 Nov miss was silent (zero NBA guard entries).
    if ((tU.getUTCDay() === 4 || tU.getUTCDay() === 5 || tU.getUTCDay() === 6) && hU === 17 && mU === 0) { ctx.waitUntil(awardsTick(env).then(async (out) => { const p = out && out.potw, t = out && out.totw; await guardLog(env, "awards_tick", `md${(out && out.round) || "?"} potw=${p ? (p.posted ? "posted" : p.dup ? "dup" : p.err || "skip") : "?"} totw=${t ? (t.posted ? "posted" : t.dup ? "dup" : t.err || "skip") : "?"}`, []).catch(() => null); }).catch(() => null)); return; } // 2026-11-26 (weekly awards): UCL POTW + TOTW, Thu 17:00 UTC primary, Fri/Sat 17:00 UTC catch-up for the lagging UEFA hub; fail-closed, never a stale week
    if (daily && hU !== 10) return;
    if (c === "0 10 * * *" || daily) { ctx.waitUntil(onThisDayRun(env).then(() => cxPrep(env))); return; } // weekly scorersRun replaced by per-league scorersCard after each round (2026-10-26)
    if ((c === "*/5 * * * *" || m5) && env.TABLE_V2 === "true" && env.TABLE_V2_CRON === "slot" && mU % 15 === 10) { ctx.waitUntil(table2Tick(env).finally(() => fpFlush(env))); return; }
    if ((c === "*/5 * * * *" || m5) && mU % 15 === 5) { ctx.waitUntil(standingsRun(env).finally(() => fpFlush(env))); return; } // 2026-11-24 (standings round-complete fix): 15-min slot, opposite phase from table2Tick's :10 — the round posts shortly after its last FT instead of on the next gap day
    if ((c === "*/5 * * * *" || m5) && env.CUPS_X !== "false" && mU % 15 === 0) { ctx.waitUntil(cupsTick(env).then((r) => (r.ran ? null : ytRun(env).then(() => lineupRun(env)).then(() => cupRun(env)))).finally(() => fpFlush(env))); return; } // cups automation slot (falls back when idle)
    if (c === "*/5 * * * *" || m5) { ctx.waitUntil(ytRun(env).then(() => lineupRun(env)).then(() => cupRun(env)).finally(() => fpFlush(env))); return; }
    // 2026-11-20 (duplicate Ronaldo goal): serialize the per-minute tick — a slow tick (>60 s) overlaps the next cron invocation and both process the same events (the HT dup_event + the orphaned Galeno pub: claim both point at concurrency). The loser logs tick_overlap and skips the per-minute chain only (the time-gated jobs above already returned; foEvaluate above still runs). Lock TTL 180 s bounds the skip window if a tick dies mid-chain; the lock is released when the chain finishes. Fail-open: claimOnce returns true when the DO+KV are both down, so the tick proceeds (publishing never stops on a lock outage). Skipped ticks lose nothing: the feed HWM does not advance on them, so events are picked up later inside the 30-min MAX_AGE window.
    let tickLock = true;
    try { tickLock = await claimOnce(env, "tick:lock", 180, "tick"); } catch { tickLock = true; }
    if (!tickLock) { await guardLog(env, "tick_overlap", "per-minute tick skipped — previous tick still running", [c || "cron"]).catch(() => null); await kvFlush(env).catch(() => null); } // GUARD-LOG RESTORE (2026-11-24): the overlap line has no chain to ride on — flush it inline now (handler is still running).
    else { const chain = kickoffTick(env).catch(() => null).then(async (ko) => { await logTickSkips(env, "ko", ko); await lineupKoWatch(env).catch(() => null); return mustCoverTick(env).catch(() => null); }).then(async (mc) => { await logTickSkips(env, "mc", mc); return manualFtTick(env).catch(() => null); }).then(() => nbaGameTick(env).catch(() => null)).then(() => feedSplitTick(env).catch(() => null)).then(() => { CLAIM_CRIT = false; return storyDrain(env); }).catch(() => null).finally(() => unclaim(env, "tick:lock").catch(() => null)); ctx.waitUntil(chain); await chain.catch(() => null); await kvFlush(env).catch(() => null); } // 2026-11-24 (rebase onto main 0e960f51, PR #19 NBA): nbaGameTick step kept in the chain (after manualFtTick, before feedSplitTick). GUARD-LOG RESTORE (2026-11-24): await the chain inline (cron limit is 15 min; the chain already runs within it) and flush inline after it, so the parent's lines (feed_split_ok, late_goal_recovery, goal_retracted, tick skips) are durable before the tick ends. ctx.waitUntil(chain) is kept so the runtime still tracks the work if the handler is somehow cut short. 2026-11-17 v78: reliable paths FIRST (ESPN kickoff detector + must-cover safety net) — the Bluesky feed is the flaky one; if it stalls, the KOs/FTs must still post. Dedupe is order-independent (shared keys), so reordering cannot duplicate; koPublish/mcPublish save+restore CLAIM_CRIT around their claims. 2026-11-22 Stage 2 (structural fix): the feed step is feedSplitTick — the feed loop runs in its own invocation via the FEED_SELF binding (fresh 50-fetch budget). 2026-11-25 (subrequest-budget fix): a split failure SKIPS the feed this tick — no inline fallback (the inline run inside the loaded scheduled invocation is the proven budget bomb); the HWM does not advance, so the next tick retries inside the 30-min window and mustCover still posts goals/FTs meanwhile. 2026-11-24 (Botafogo radical fix): the tick return values are NO LONGER discarded — their skip reasons are guard-logged (logTickSkips), and the lineup-without-KO detector (lineupKoWatch) runs right after kickoffTick.
  },
  async _fetchMain(req, env0) { // GET /?dry=1 to preview without posting
    const env = wrapState(env0); if (env !== env0) env0.STATE = env.STATE; // KV BURN FIX (2026-11-23): share the ONE wrapper with GOALBOT.fetch's finally, so kvFlush flushes THIS invocation's putBatch (guard log + state claims) — never a fresh empty wrapper, and never the raw env (which cost 1 raw KV put per split feed invocation = 48/hour, 1,084/day).
    NM_BUDGET = 5; CLAIM_CRIT = false;
    if (new URL(req.url).pathname === "/tags") { try { return await tagsRoute(req, env); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 160) }, { status: 500 }); } }
    await tagsLoad(env).catch(() => null); // hashtag dictionary (KV tags:dict, <= 1 read / 10 min / isolate)
    if (new URL(req.url).pathname === "/dostats") { // #27: QuotaDO rows written today (self-counted); x-kahwa-key = QUOTA_KEY
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      try { return Response.json(await quotaDO(env0, { op: "wc" })); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 120), writes: null }); }
    }
    if (new URL(req.url).pathname === "/kvthr") { // KV guard v2: POST {src, ops:{r,w,d,l,err,limitHit}, lvl?, why?} (x-kahwa-key = QUOTA_KEY)
      if (!env.QUOTA_KEY || (req.headers.get("x-kahwa-key") || new URL(req.url).searchParams.get("k")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      try { return Response.json(await quotaDO(env0, { op: "kc_stats", src: b.src, ext: b.ops, lvl: b.lvl, why: b.why })); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 120) }, { status: 500 }); }
    } CAF_EMB_ON = env0.CAF_MARKS !== "false"; CAF_FORCE_EMB = env0.CAF_EMBLEM === "true";
    if (new URL(req.url).pathname === "/quota") { // daily quota gate API (X-Kahwa-Key = secret QUOTA_KEY)
      const u = new URL(req.url), q = u.searchParams;
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const prefix = q.get("test") === "1" ? "qtest:" : "q24:", max = parseInt(q.get("max") || "") || QUOTA_MAX;
      const kind = q.get("kind"), op = q.get("op") || (req.method === "POST" ? "reserve" : "status");
      if (op === "status" || !kind) return Response.json({ ok: true, story: await quotaStatus(env, "story", prefix, max), reel: await quotaStatus(env, "reel", prefix, max), lastSkip: JSON.parse((await env.STATE.get(prefix === "q24:" ? "qskip" : "qskip_test")) || "null"), test: prefix === "qtest:" });
      if (!QUOTA_KINDS.includes(kind) || req.method !== "POST") return Response.json({ ok: false, err: "kind must be story|reel, POST" }, { status: 400 });
      if (op === "reserve") return Response.json(await quotaReserve(env, kind, prefix, max, q.get("note") || ""));
      if (op === "release") return Response.json(await quotaRelease(env, kind, q.get("ts"), prefix));
      if (op === "clear") return Response.json(await quotaDO(env, { op: "clear", kind, prefix }));
      if (op === "seed") return Response.json(await quotaDO(env, { op: "seed", kind, prefix, list: await req.json().catch(() => []) })); // body: [ms timestamps] already published
      return Response.json({ ok: false, err: "op?" }, { status: 400 });
    }
    if (new URL(req.url).pathname === "/album" && req.method === "POST") { // daily calendar v1: one multi-image post (gateway albums / spotlight)
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (env.CAL_ALBUM === "false") return Response.json({ via: "off" });
      const b = await req.json().catch(() => ({}));
      if (env.ENABLED2 !== "true" && !b.dry) return Response.json({ via: "disabled" });
      { const r = await publishAlbum(env, b); try { await fpFlush(env); } catch {} return Response.json(r); } }
    if (new URL(req.url).pathname === "/cal") { const q = new URL(req.url).searchParams; // daily feed counter shared with the gateway
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const k = "pday:" + new Date().toISOString().slice(0, 10), n = parseInt((await env.STATE.get(k)) || "0");
      if (q.get("op") === "count" && req.method === "POST") { await env.STATE.put(k, String(n + 1), { expirationTtl: 172800 }); return Response.json({ ok: true, n: n + 1 }); }
      if (q.get("op") === "cap") return Response.json({ ok: capAllowed(env, q.get("tier") || "R", n, false), n });
      return Response.json({ n, albq: JSON.parse((await env.STATE.get("albq")) || "[]").map((x) => ({ key: x.key, due: x.due ? new Date(x.due).toISOString() : 0 })), alblast: JSON.parse((await env.STATE.get("alblast")) || "null") }); }
    if (new URL(req.url).pathname === "/storyplan") { const q = new URL(req.url).searchParams; // central story plan for sandbox/Hark scripts
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const op = q.get("op") || (req.method === "POST" ? "check" : "status");
      if (op === "status") return Response.json(await spDO(env, { op: "sp_status" }));
      if (req.method !== "POST") return Response.json({ ok: false, err: "POST" }, { status: 400 });
      const b = await req.json().catch(() => ({}));
      if (op === "check") { if (env.STORY_PLAN === "false") return Response.json({ ok: true, plan: "off" }); const key = b.key || (b.item && (b.item.story || b.item.card) ? "c" + t2hash(b.item.story || b.item.card) : "");
        return Response.json({ ...(await spDO(env, { op: "sp_check", kind: b.kind || "bdor", prio: b.prio, key, until: b.until, big: b.big, item: b.item, noqueue: b.noqueue })), key }); }
      if (op === "release") return Response.json(await spDO(env, { op: "sp_release", key: b.key, dropKey: !!b.dropKey }));
      if (op === "big") return Response.json(await spDO(env, { op: "sp_big" }));
      if (op === "drain") return Response.json(await storyDrain(env));
      return Response.json({ ok: false, err: "op?" }, { status: 400 }); }
    if (new URL(req.url).pathname === "/table2") { const q = new URL(req.url).searchParams;
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (env.TABLE_V2 !== "true" && q.get("dry") !== "1") return Response.json({ off: true });
      return Response.json(await table2Tick(env, { dry: q.get("dry") === "1" })); }
    if (new URL(req.url).pathname === "/cups") { const q = new URL(req.url).searchParams; // cups automation tick (X-Kahwa-Key or k=QUOTA_KEY); dry=1 never posts
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (q.get("act") === "1") return Response.json(await cxActive(env, Date.now()));
      return Response.json(await cupsTick(env, { dry: q.get("dry") !== "0", only: q.get("id") || null, force: true, now: +q.get("now") || 0 })); }
    if (new URL(req.url).pathname === "/manual") { // manual FT results for tournaments no source covers (Amputee WC 2026) — X-Kahwa-Key or k=QUOTA_KEY. POST {list:[{key,home,away,hs,as,comp,round,date,kind,status}]} writes KV manual:ft (5d TTL); GET returns it. The minute tick (manualFtTick) publishes entries once via mcPublish — Final: ko+goal+ft (goal entries need player/min/team + hs/as after the goal, each goal its own key); QF/SF: ft only.
      const q = new URL(req.url).searchParams;
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (req.method === "POST") { const b = await req.json().catch(() => null); if (!b || !Array.isArray(b.list)) return Response.json({ ok: false, err: "list[] required" }, { status: 400 }); await env.STATE.put("manual:ft", JSON.stringify(b.list.slice(0, 32)), { expirationTtl: 86400 * 5 }); return Response.json({ ok: true, n: b.list.length }); }
      return Response.json({ list: JSON.parse((await env.STATE.get("manual:ft")) || "[]") }); }
    if (new URL(req.url).pathname === "/ranking") { // FIFA ranking post (owner 2026-11-15): daily cron-job.org GET ?t=BULLETIN_TOKEN ; dry=1 builds without posting; check=1 reports current vs stored
      const q = new URL(req.url).searchParams;
      if (!env.BULLETIN_TOKEN || q.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 });
      if (q.get("check") === "1") { const d = await fifaRankingFetch(env); if (d.err) return Response.json({ ok: false, err: d.err }); const last = JSON.parse((await env.STATE.get("ranking:last")) || "null"); return Response.json({ ok: true, current: d.updated, next: d.next, stored: last, dup: !!(last && last.updated === d.updated.iso), top1: d.rows[0], alg: d.alg, src: d.via, card: rankingCardUrl(d.rows, d.updated) }); }
      if (q.get("clear") === "1") { await env.STATE.delete("ranking:last"); const c = JSON.parse((await env.STATE.get("ranking:last")) || "null"); return Response.json({ ok: true, cleared: true, stored: c }); } // 2026-11-18 FIFA re-trigger: delete the DO+KV dup guard (ranking:last lives in the QuotaDO, not KV — API deletes cannot reach it)
      if (q.get("seed") === "1") return Response.json(await rankingSeed(env)); // one-time deploy step: seed ranking:last with the current official release (7 Oct) so the first cron run does not re-post it
      return Response.json(await rankingTick(env, { dry: q.get("dry") === "1" }));
    }
    if (new URL(req.url).pathname === "/awards") { // weekly UCL awards (POTW + TOTW): Thu 17:00 UTC tick (Fri/Sat catch-up); dry=1 builds without posting; check=1 reports current round + stored keys; same BULLETIN_TOKEN auth as /ranking
      const q = new URL(req.url).searchParams;
      if (!env.BULLETIN_TOKEN || q.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 });
      if (q.get("check") === "1") { const r = await awardsRound(env); if (r.err) return Response.json({ ok: false, err: r.err }); const pk = await env.STATE.get(`awards:potw:${AWARDS_SEASON}:${r.round}`); const tk = await env.STATE.get(`awards:totw:${AWARDS_SEASON}:${r.round}`); return Response.json({ ok: true, round: r.round, ids: r.ids.length, potw: !!pk, totw: !!tk }); }
      return Response.json(await awardsTick(env, { dry: q.get("dry") === "1" }));
    }
    if (new URL(req.url).pathname === "/bulletin" && req.method === "POST") { // daily video bulletin from GitHub Actions
      if (!env.BULLETIN_TOKEN || new URL(req.url).searchParams.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 });
      const b = await req.json(); const key = "bul:" + (b.date || new Date().toISOString().slice(0, 10));
      if (b.check) return Response.json({ dup: !!(await env.STATE.get(key)) });
      if (await env.STATE.get(key)) return Response.json({ dup: true, via: await env.STATE.get(key) });
      let via = "";
      b.message = tagify(b.message || "", [], "reel"); // video bulletin = reel: <= 3 tags (hashtag method v2)
      if (!b.dry) {
        const bp = await bufferPost(env, b.message, "", b.video);
        if (bp === true) via = "buffer"; // any chain provider published (Buffer/Zernio/WoopSocial/ShapelessAI/Hermoso); exact one in "provider"
        else if (bp) via = String(bp); // guard_block / quota_skip: nothing went out, not recorded as posted, no Make fallback
        else { const r = await fetch(env.MAKE_VIDEO, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ video: b.video, title: b.title, message: b.message }) }); via = r.ok ? "make" : "fail:" + r.status; }
        if (via === "buffer" || via === "make") await env.STATE.put(key, via, { expirationTtl: 864000 });
      } else via = "dry";
      return Response.json({ via, provider: via === "buffer" ? LAST_VIA : via, berr: JSON.parse((await env.STATE.get("berr")) || "null") });
    }
    const im = new URL(req.url).pathname.match(/^\/img\/(goal|ft|ko|var|pen)\.jpg$/);
    if (im) {
      const buf = await env.STATE.get("img:" + im[1], "arrayBuffer");
      return buf ? new Response(buf, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } }) : new Response("no", { status: 404 });
    }
    if (new URL(req.url).pathname === "/health") { // 2026-10-27 forever: read-only publisher + state report for kahwa-watchdog (k=QUOTA_KEY)
      const q = new URL(req.url).searchParams;
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const T = (ms) => AbortSignal.timeout(ms), out = { t: new Date().toISOString() }, d = new Date().toISOString().slice(0, 10), mo = d.slice(0, 7), tH0 = Date.now(), timings = {};
      const J = async (k) => { try { return JSON.parse((await env.STATE.get(k)) || "null"); } catch { return await env.STATE.get(k); } };
      // 2026-11-21 /health hang fix: every sub-probe runs IN PARALLEL with a 2.5 s cap each (was: 7 upstream fetches SEQUENTIAL with 10-20 s caps each, + ~30 sequential KV gets, + an untimed Durable-Object call — the sum alone beat the watchdog's 12 s readHealth cap, and any one hung upstream stalled the whole endpoint). Worst case now ~2.5 s. Per-section ms in out.timings. (Caps were 5 s in the first #151 cut; live the first read still took ~5 s, which overflowed the watchdog's 15 s publishers budget on its 8 s-wait retry for a NEW issue — tightened to 2.5 s so read+wait+re-read = ~13 s.)
      const timed = async (name, fn) => { const s = Date.now(); try { return await fn(); } catch (e) { return { err: String(e).slice(0, 200) }; } finally { timings[name] = Date.now() - s; } };
      const kvP = timed("kv", async () => { const [bok, bskip, zskip, wskip, pday, bday, zday, count, count2, guardRaw, sok, serr, hok, herr, sskip, hskip, sday, hday, zokday, bokday, sokday, hokday, wokday, zok, wok, berr, zerr, werr, feedLastrun, feedWdlog] = await Promise.all([env.STATE.get("bok"), env.STATE.get("bskip"), env.STATE.get("zskip"), env.STATE.get("wskip"), env.STATE.get("pday:" + d), env.STATE.get("bday:" + d), env.STATE.get("zday:" + d), env.STATE.get("count:" + mo), env.STATE.get("count2:" + mo), env.STATE.get("guard:log"), J("sok"), J("serr"), J("hok"), J("herr"), env.STATE.get("sskip"), env.STATE.get("hskip"), env.STATE.get("sday:" + d), env.STATE.get("hday:" + d), env.STATE.get("zokday:" + d), env.STATE.get("bokday:" + d), env.STATE.get("sokday:" + d), env.STATE.get("hokday:" + d), env.STATE.get("wokday:" + d), J("zok"), J("wok"), J("berr"), J("zerr"), J("werr"), env.STATE.get("feed:lastrun"), env.STATE.get("feed:wdlog")]); return { bok, zok, wok, berr, zerr, werr, bskip, zskip, wskip, pday, bday, zday, count, count2, guard: (guardRaw || "").slice(0, 300), sok, serr, hok, herr, sskip, hskip, sday, hday, zokday, bokday, sokday, hokday, wokday, feedLastrun, feedWdlog }; });
      const bufP = timed("buffer", async () => { try { if (env.BUFFER_KEY) { const r = await fetch("https://api.buffer.com", { method: "POST", signal: T(2500), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: `query { channel(input:{id:${JSON.stringify(env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0")}}) { id isDisconnected isLocked } }` }) }); const j = await r.json().catch(() => null); return { http: r.status, ch: j?.data?.channel || null, err: j?.errors ? JSON.stringify(j.errors).slice(0, 200) : null }; } else return { err: "no key" }; } catch (e) { return { err: String(e).slice(0, 200) }; } });
      const zerP = timed("zernio", async () => { try { if (env.ZERNIO_KEY) { const r = await fetch("https://zernio.com/api/v1/accounts", { signal: T(2500), headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const j = await r.json().catch(() => null); const a = (j?.accounts || []).find((x) => x._id === (env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a")); return { http: r.status, acct: a ? { isActive: a.isActive, enabled: a.enabled, needsReconnection: a.needsReconnection, platformStatus: a.platformStatus, reason: a.platformStatusReason, tokenExpiresAt: a.tokenExpiresAt, rateLimitedUntil: a.rateLimitedUntil } : null }; } else return { err: "no key" }; } catch (e) { return { err: String(e).slice(0, 200) }; } });
      const wooP = timed("woop", async () => { try { if (env.WOOP_KEY) { const r = await fetch(`https://api.woopsocial.com/v1/social-accounts?projectId=${env.WOOP_PROJECT || "188444136934735872"}`, { signal: T(2500), headers: { authorization: "Bearer " + env.WOOP_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const j = await r.json().catch(() => null); const a = (Array.isArray(j) ? j : j?.data || []).find((x) => x.id === (env.WOOP_ACCOUNT || "188444449943060480")); return { http: r.status, acct: a ? { status: a.status } : null }; } else return { err: "no key" }; } catch (e) { return { err: String(e).slice(0, 200) }; } });
      const pubP = timed("pubHealth", async () => { try { return await pubHealth(env); } catch (e) { return { pubHealthErr: String(e).slice(0, 200) }; } });
      const kuP = timed("kvUsage", () => Promise.race([kvUsage(env), new Promise((res) => setTimeout(() => res({ err: "timeout 2000ms" }), 2000))])); // kvUsage is an untimed Durable-Object call — race it so a wedged DO can never stall /health
      const [kv, buffer, zernio, woop, pub, kvUsageV] = await Promise.all([kvP, bufP, zerP, wooP, pubP, kuP]);
      out.kv = kv; out.buffer = buffer; out.zernio = zernio; out.woop = woop;
      if (pub && pub.pubHealthErr) out.pubHealthErr = pub.pubHealthErr; else if (pub) Object.assign(out, pub);
      out.kvUsage = kvUsageV; // self-measured KV ops today + watchdog ext + gateway reserve, pct per op type, throttle level (watchdog: alert 70 %)
      out.chain = { order: "buffer>zernio>woop>hermoso>shapeless>make", story: "zernio>buffer", on: { buffer: env.BUFFER_ON, zernio: env.ZERNIO_ON, woop: env.WOOP_ON, shapeless: env.SHAPELESS_ON, hermoso: env.HERMOSO_ON }, keys: { buffer: !!env.BUFFER_KEY, zernio: !!env.ZERNIO_KEY, woop: !!env.WOOP_KEY, shapeless: !!env.SHAPELESS_KEY, hermoso: !!env.HERMOSO_KEY } };
      out.timings = timings; out.healthMs = Date.now() - tH0;
      return Response.json(out);
    }
    // ===== Daily counters — what each one means (2026-11-19, counter fix) =====
    // <leg>day:<date> (zday/bday/sday/hday) = ATTEMPTS. zday/bday are incremented
    // unconditionally after every attempt (they drive the daily caps: zernioCapped /
    // BUFFER_DAILY); sday counts only attempts that consumed a Shapeless free-plan
    // slot; hday counts only pid-bearing attempts. They do NOT count publishes —
    // on 19 Nov, zday read 23 while 0 posts had succeeded. <leg>okday:<date>
    // (zokday/bokday/sokday/hokday/wokday) = VERIFIED SUCCESSES only, incremented
    // next to the <leg>ok record, only when the leg returns ok. ?*stat `today`
    // returns the success counter; `attempts` returns the attempt counter.
    // pday:<date> is NOT a publish count either: it is the day-cap counter,
    // incremented when an event passes the day-cap check (it counts cap-passing
    // events, incl. guard blocks/dups) — it is a cap input, not a success count.
    if (new URL(req.url).searchParams.get("sstat") === "1") return Response.json({ on: env.SHAPELESS_ON, hasKey: !!env.SHAPELESS_KEY, today: await env.STATE.get("sokday:" + new Date().toISOString().slice(0, 10)), attempts: await env.STATE.get("sday:" + new Date().toISOString().slice(0, 10)), cap: env.SHAPELESS_DAILY || "10", lastOk: JSON.parse((await env.STATE.get("sok")) || "null"), lastErr: JSON.parse((await env.STATE.get("serr")) || "null"), skip: await env.STATE.get("sskip") });
    if (new URL(req.url).searchParams.get("hstat") === "1") return Response.json({ on: env.HERMOSO_ON, hasKey: !!env.HERMOSO_KEY, today: await env.STATE.get("hokday:" + new Date().toISOString().slice(0, 10)), attempts: await env.STATE.get("hday:" + new Date().toISOString().slice(0, 10)), lastOk: JSON.parse((await env.STATE.get("hok")) || "null"), lastErr: JSON.parse((await env.STATE.get("herr")) || "null"), skip: await env.STATE.get("hskip") });
    { const pt = new URL(req.url).searchParams.get("ptest"); // publisher key tests (X-Kahwa-Key). ptest=read: read-only probes; ptest=sched: schedule a 2027 post on ShapelessAI + a 2027 DRAFT on Hermoso, read back, cancel (nothing public)
      if (pt) {
        if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
        if (pt === "read") return Response.json(await pubHealth(env));
        if (pt === "album") { // ShapelessAI multi-image check: upload 2 images, schedule a 2027 post, read back, cancel (nothing public)
          const out = {}, T = (ms) => AbortSignal.timeout(ms), A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim() };
          try { const keys = [];
            for (const u of ["https://res.cloudinary.com/rilfrzt6/image/upload/v1793137639/kahwa_br/cch87v4pphilcvgj4fly.jpg", "https://res.cloudinary.com/rilfrzt6/image/upload/v1793137641/kahwa_br/ailqxoph34oxdpqf2asf.jpg"]) {
              const m = await fetch(u); const up = await fetch(`https://shapelessai.com/api/studio/attachments/albumtest-${Date.now().toString(36)}-${keys.length}.jpg`, { method: "PUT", headers: { ...A, "content-type": "image/jpeg" }, body: await m.arrayBuffer(), signal: T(60000) });
              const j = await up.json().catch(() => ({})); keys.push(j?.attachment?.mediaKey); out["upload" + keys.length] = up.status; }
            const r = await fetch("https://shapelessai.com/api/posts", { method: "POST", headers: { ...A, "content-type": "application/json" }, signal: T(30000), body: JSON.stringify({ connectionId: env.SHAPELESS_CONN || "156f60a5-0199-483a-9dba-3d399b14c51d", postText: "اختبار ألبوم غير منشور (2027) يلغى فورا", mediaKeys: keys, scheduledAt: new Date(Date.UTC(2027, 5, 1, 10)).toISOString() }) });
            const d = await r.json().catch(() => ({})); out.create = r.status; out.status = d.status; out.media = (d.mediaKeys || d.media || d.attachments || []).length; out.raw = JSON.stringify(d).slice(0, 400);
            if (d.id) { const x = await fetch("https://shapelessai.com/api/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.cancel = x.status; }
          } catch (e) { out.err = String(e).slice(0, 200); }
          return Response.json(out);
        }
        if (pt === "sched") {
          const out = {}, T = (ms) => AbortSignal.timeout(ms), txt = "اختبار غير منشور (2027) يلغى فورا";
          try { const A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "content-type": "application/json" };
            const r = await fetch("https://shapelessai.com/api/posts", { method: "POST", headers: A, signal: T(30000), body: JSON.stringify({ connectionId: env.SHAPELESS_CONN || "156f60a5-0199-483a-9dba-3d399b14c51d", postText: txt, scheduledAt: "2027-06-01T10:00:00Z" }) });
            const d = await r.json().catch(() => ({})); out.shapeless = { create: r.status, status: d.status, err: d.error || null };
            if (d.id) { const x = await fetch("https://shapelessai.com/api/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.shapeless.cancel = x.status; const g = await fetch("https://shapelessai.com/api/posts/" + d.id, { headers: A, signal: T(15000) }); out.shapeless.after = g.status + " " + ((await g.json().catch(() => ({})))?.status || ""); }
          } catch (e) { out.shapeless = { err: String(e).slice(0, 200) }; }
          try { const A = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "content-type": "application/json" };
            const r = await fetch("https://app.hermoso.ai/v1/posts", { method: "POST", headers: A, signal: T(30000), body: JSON.stringify({ channels: ["facebook"], caption: txt, scheduled_at: "2027-06-01T10:00:00Z", visibility: "draft", targets: { pageId: env.HERMOSO_PAGE || "1376897938841799" } }) });
            const d = await r.json().catch(() => ({})); out.hermoso = { create: r.status, status: d.status, pageId: d?.targets?.pageId, err: d.error || null };
            if (d.id) { const x = await fetch("https://app.hermoso.ai/v1/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.hermoso.cancel = x.status + " " + JSON.stringify(await x.json().catch(() => ({}))).slice(0, 80); }
          } catch (e) { out.hermoso = { err: String(e).slice(0, 200) }; }
          return Response.json(out);
        }
      }
    }
    if (new URL(req.url).searchParams.get("feedplan") === "1") return Response.json(await fpReport(env)); // feed plan shadow report (read-only)
    if (new URL(req.url).searchParams.get("bstat") === "1") return Response.json({ on: env.BUFFER_ON, today: await env.STATE.get("bokday:" + new Date().toISOString().slice(0, 10)), attempts: await env.STATE.get("bday:" + new Date().toISOString().slice(0, 10)), lastOk: await env.STATE.get("bok"), lastErr: JSON.parse((await env.STATE.get("berr")) || "null"), skipToday: await env.STATE.get("bskip") });
    if (new URL(req.url).searchParams.get("zstat") === "1") return Response.json({ on: env.ZERNIO_ON, hasKey: !!env.ZERNIO_KEY, today: await env.STATE.get("zokday:" + new Date().toISOString().slice(0, 10)), attempts: await env.STATE.get("zday:" + new Date().toISOString().slice(0, 10)), lastOk: JSON.parse((await env.STATE.get("zok")) || "null"), lastErr: JSON.parse((await env.STATE.get("zerr")) || "null"), skip: await env.STATE.get("zskip"), livePostWired: FO_LIVE_POST_WIRED && env.FAILOVER_SHADOW === "false" && env.ENABLED === "true" }); // failover indicator: true only when the live-post path is armed AND publishing is on
    if (new URL(req.url).searchParams.get("wstat") === "1") return Response.json({ on: env.WOOP_ON, hasKey: !!env.WOOP_KEY, today: await env.STATE.get("wokday:" + new Date().toISOString().slice(0, 10)), lastOk: JSON.parse((await env.STATE.get("wok")) || "null"), lastErr: JSON.parse((await env.STATE.get("werr")) || "null"), skip: await env.STATE.get("wskip") });
    if (new URL(req.url).searchParams.get("ztest") === "2") { // non-public create test: schedule a Zernio story for 2027, read it back, delete it (X-Kahwa-Key)
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const H = { "content-type": "application/json", authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" };
      const r = await fetch("https://zernio.com/api/v1/posts", { method: "POST", headers: H, body: JSON.stringify({ content: "TEST worker (scheduled 2027, deleted)", mediaItems: [{ type: "image", url: "https://res.cloudinary.com/rilfrzt6/image/upload/v1793057095/kahwa_br/qorfqtjbxomjkxl3dvsl.jpg" }], platforms: [{ platform: "facebook", accountId: env.ZERNIO_ACCOUNT, platformSpecificData: { contentType: "story" } }], scheduledFor: "2027-06-01T10:00:00Z" }) });
      const d = await r.json().catch(() => ({})); const id = d?.post?._id;
      const del = id ? (await fetch("https://zernio.com/api/v1/posts/" + id, { method: "DELETE", headers: H })).status : null;
      return Response.json({ create: r.status, status: d?.post?.status, id, delete: del });
    }
    if (new URL(req.url).searchParams.get("ztest") === "1") { if (!env.ZERNIO_KEY) return Response.json({ err: "no ZERNIO_KEY" }); const r = await fetch("https://zernio.com/api/v1/accounts", { headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const d = await r.json().catch(() => null); return Response.json({ status: r.status, accounts: (d?.accounts || []).map((a) => ({ id: a._id, platform: a.platform, name: a.username, active: a.isActive })) }); }
    if (new URL(req.url).searchParams.get("btest") === "1") { if (!env.BUFFER_KEY) return Response.json({ err: "no BUFFER_KEY" }); const r = await fetch("https://api.buffer.com", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: "query { account { id email organizations { id name } } }" }) }); return Response.json({ status: r.status, len: env.BUFFER_KEY.length, body: await r.json().catch(() => null) }); }
    const tq = new URL(req.url).searchParams.get("tr"); if (tq) return Response.json({ q: tq, team: tr(tq), player: pl(tq) }); // dictionary view only (no MT)
    if (new URL(req.url).searchParams.get("review") === "1") { let guard = JSON.parse((await env.STATE.get("guard:log")) || "[]"); if (d1On(env)) { try { const d1g = await d1GuardRead(env, 100); const seen = new Set(guard.map((g) => (g.t || "") + "|" + (g.what || "") + "|" + (g.text || ""))); for (const g of d1g) { const k = (g.t || "") + "|" + (g.what || "") + "|" + (g.text || ""); if (!seen.has(k)) { seen.add(k); guard.push(g); } } guard.sort((a, b) => String(b.t || "").localeCompare(String(a.t || ""))); guard = guard.slice(0, 100); } catch {} } return Response.json({ names: JSON.parse((await env.STATE.get("rev:names")) || "[]"), guard }); }
    if (new URL(req.url).searchParams.get("d1backfill") === "1") { if (!env.BULLETIN_TOKEN || new URL(req.url).searchParams.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 }); const q = new URL(req.url).searchParams; return Response.json(await d1Backfill(env, q.get("cursor") || "")); } // D1 backfill (2026-11-26): one DO page per call, idempotent; repeat with ?cursor=<next> until done=true
    const nq = new URL(req.url).searchParams.get("name"); // full resolution test (X-Kahwa-Key): ?name=X&kind=P|T&team=Y&nocache=1
    if (nq) { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const q = new URL(req.url).searchParams, kind = q.get("kind") === "T" ? "T" : "P", tn = kind + nq + (kind === "P" ? "@@" + (q.get("team") || "") : "");
      const r = await resolveNames([tn], q.get("nocache") === "1" ? { STATE: { get: async () => null, put: async () => {} } , VOICE: env.VOICE, VOICE_TOKEN: env.VOICE_TOKEN } : env);
      return Response.json({ q: nq, kind, a: r.got[tn], how: r.how[tn] }); }
    const job = new URL(req.url).searchParams.get("job");
    if (job === "table2") { const q = new URL(req.url).searchParams; return Response.json(await table2Tick(env, { dry: true, force: true, lg: q.get("lg") || "eng.1", kind: q.get("kind") || "round" })); }
    if (job === "feed") { // 2026-11-22 (structural fix): feed loop in its own invocation — QUOTA_KEY-gated; dry=1 preview, probe=self transport probe
      if (!feedAuthOk(req, env)) return new Response("no", { status: 403 });
      const q = new URL(req.url).searchParams;
      return Response.json(await feedJob(env, { dry: q.get("dry") === "1", probe: q.get("probe") || null }));
    }
    if (job) { const f = { fixtures: fixturesRun, lineup: lineupRun, kickoff: (e) => kickoffTick(e, true), mustcover: (e) => mustCoverTick(e, true), standings: (e) => standingsRun(e, true, true), scorers: async (e) => { const o = [], lg = new URL(req.url).searchParams.get("lg"); for (const L of ESPN_LG.filter((x) => LG_LOGO[x.k] && (!lg || x.k === lg))) await scorersCard(e, L, true, o); return o; }, otd: onThisDayRun, cup: (e, d) => cupRun(e, d, new URL(req.url).searchParams.get("lg")), bracket: (e, d) => bracketRun(e, d, new URL(req.url).searchParams.get("lg"), +new URL(req.url).searchParams.get("y") || null) }[job]; if (f) return Response.json(await f(env, true)); }
    if (new URL(req.url).searchParams.get("yt") === "1") return Response.json(await ytRun(env, true));
    const dry = new URL(req.url).searchParams.get("dry") === "1";
    if (dry) { const out = await run(env, true); const ko = await kickoffTick(env, true); const mc = await mustCoverTick(env, true); const mf = await manualFtTick(env, true); const fo = await foEvaluate(env, true); return Response.json({ out, kickoff: ko, mustcover: mc, manual: mf, failover: fo }); } // dry-run shows the kickoff detector + must-cover net + manual FT + failover liveness check (read-only)
    return Response.json(await run(env, dry));
  },
};
const fetchMain = GOALBOT._fetchMain; delete GOALBOT._fetchMain;
GOALBOT.fetch = async (req, env0, ctx0) => { try { return await fetchMain(req, env0); } finally { try { if (ctx0 && ctx0.waitUntil) ctx0.waitUntil(kvFlush(wrapState(env0))); } catch {} } }; // KV guard v2: count fetch-path KV ops too — KV BURN FIX (2026-11-23): flush the WRAPPED env, not the raw env0. _fetchMain shares its wrapper onto env0.STATE, so wrapState here is a no-op returning env0 and kvFlush flushes the handler's own batch (guard log + state claims) to the DO. The raw flush used to let guardFlush fall back to a raw KV put of guard:log on every invocation that logged a line — the split feed job logs feed_job_ok on every run, so every non-m5 tick cost 1 raw KV put (48/hour, 1,084/day, over the free 1,000/day limit).
export default GOALBOT;
export const __foTest = { foCheck, foEvaluate, foRecord, foPost }; // test/diagnostic hook (tffh copy only): lets a node harness call the failover detector/poster with a mock env; the Worker runtime uses only the default export

// ===================== AUDIT 2026-10-28 (build_audit2.py) =====================
// (A) TOP / popular teams by TEAM IDENTITY (teamKey + dictionary Arabic name), never by substring.
//     Bug: TOP_RE "Atl[eé]tico" flagged every "Atlético X" (Copa del Rey minnows); popular() substring list ("atletico", "inter", "roma",
//     "paris", "newcastle", "arsenal") made Elche–Atlético Pinatarense and Mirandés–Atlético Tordesillas "popular" (both posted 27 Oct),
//     and "\bFrance\b" on the whole Bluesky line matched the league name "Coupe de France".
const TOP_TEAMS = ["Real Madrid", "Barcelona", "Atlético Madrid", "Atletico Madrid", "Atlético de Madrid", "Atletico de Madrid", "Manchester City", "Man City",
  "Manchester United", "Man United", "Man Utd", "Liverpool", "Arsenal", "Chelsea", "Bayern Munich", "Bayern München", "Bayern Munchen", "FC Bayern", "Bayern",
  "Borussia Dortmund", "Dortmund", "Paris Saint-Germain", "Paris Saint Germain", "Paris SG", "PSG", "Inter", "Inter Milan", "Internazionale", "AC Milan",
  "Juventus", "Napoli", "SSC Napoli", "MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad", "JS Kabylie", "ES Setif", "ES Sétif",
  "Algeria", "Morocco", "Egypt", "Argentina", "Brazil", "France", "Spain", "England", "Portugal", "Germany", "Belgium", "Italy", "Croatia", "Türkiye", "Turkey", "Netherlands", "Denmark", "Switzerland", "Norway", "Austria", "Poland", "Sweden", "Serbia", "Ukraine", "Wales", "Scotland", "Czech Republic", "Czechia"];
const POP_TEAMS = [...TOP_TEAMS, "AS Roma", "Roma", "Marseille", "Olympique Marseille", "Olympique de Marseille", "Tottenham", "Tottenham Hotspur", "Spurs",
  "Newcastle", "Newcastle United",
  "Aston Villa", "Sporting CP", "Sporting Lisbon", "Sporting", "Porto", "FC Porto", "PSV Eindhoven", "PSV", "Feyenoord", "Feyenoord Rotterdam", "Galatasaray", "Galatasaray SK", "Club Brugge", "Real Betis", "RB Leipzig", "Leipzig",
  "Benfica", "SL Benfica", "Celtic", "Celtic FC"]; // 2026-11-24 (radical fix, audit 24 Nov — PROPOSED, needs Momo's approval): all 9 are in the 2026-27 UCL league phase — the lineup gate was missing clubs actually playing Europe's biggest games this season. Every one is also in BIG (see the BIG invariant test) or popular() disagrees with the lineup gate. 2026-11-26 (Momo, beIN first tier): Benfica + Celtic added here and in BIG.
const ALG_MEGA = ["MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad", "JS Kabylie", "ES Setif", "ES Sétif", "Algeria"];
const keySet = (L) => new Set(L.map((x) => teamKey(x).k));
const TOP_K = keySet(TOP_TEAMS), POP_K = keySet(POP_TEAMS), ALGM_K = keySet(ALG_MEGA);
// owner rule 2026-11-20 (Momo: Algerian league — important matches only):
// Biskra–Sétif must not post; only big-vs-big league matches, cup SF/final,
// Super Cup final, and (unchanged) CAF matches of Algerian clubs.
// Dedicated Big-7 set — do NOT reuse ALG_MEGA (only 5 clubs). Name variants
// included ("MC Algiers", "USM Algiers") because teamKey does NOT collapse them.
const ALG_L1_RE = /^(Ligue 1|Algerian Ligue 1|Algerian Ligue Professionnelle 1)$/i;
const ALG_CUP_RE = /Algerian Cup|Algeria Cup/i; // NOT Super Cup (tested separately)
// 2026-11-21 (Algeria Cup prep — cup starts Thu 3 Dec 2026): the feed
// actor's cup string is UNVERIFIED — the cup has not started yet, so no
// actor post exists to read it from (PLAN 20 Nov §2.4/§7). "Algerian Cup"
// is the Wikipedia / LG_MORE name, but odds and FotMob-style sources write
// "Algeria Cup", and FotMob writes bare "Cup" for Egypt's cup — so the
// actor may plausibly write any of the three. Before this patch only
// "Algerian Cup" gated Tier B: an "Algeria Cup" post fell through
// isAlgDomestic ("") so algImportantMatch returned true and ANY cup tie
// (e.g. Biskra vs a minnow) would post, violating Momo's big-vs-big rule.
// "Mobilis Algerian Cup" (sponsored name) already matched by substring.
// Bare "Cup" is matched ONLY from the algeria actor (below) — elsewhere
// bare "Cup" is Egypt's cup and must never be caught here.
const ALG_SC_RE = /Algerian Super Cup/i;
const ALG_BIG7 = ["MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad",
  "JS Kabylie", "ES Setif", "ES Sétif", "CS Constantine", "MC Oran"];
const ALG_BIG7_K = keySet(ALG_BIG7);
const isAlgBig7 = (n) => { const t = teamKey(n || ""); return !!t.k && !t.women && !t.youth && ALG_BIG7_K.has(t.k); };
// Is this an Algerian domestic match? "Ligue 1" alone is ambiguous with the
// French league — the actor disambiguates (same pattern as line 989).
// Cup / Super Cup league strings are distinct, so they match on name alone.
function isAlgDomestic(league, actor) {
  const L = String(league || "");
  if (ALG_SC_RE.test(L)) return "supercup";
  if (ALG_CUP_RE.test(L)) return "cup";
  if (/^Cup$/i.test(L) && String(actor || "").startsWith("algeria")) return "cup"; // bare "Cup" from the algeria actor only (FotMob-style naming; cf. Egypt's bare "Cup")
  if (/^Algerian Ligue/i.test(L)) return "l1"; // distinct string — no actor needed (must-cover/manual carry no algeria actor; mirrors isSauDomestic)
  if (ALG_L1_RE.test(L) && String(actor || "").startsWith("algeria")) return "l1"; // bare "Ligue 1": genuinely shared with France — feed actor disambiguates
  return "";
}
function algImportantMatch(home, away, league, actor) {
  const kind = isAlgDomestic(league, actor);
  if (!kind) return true;                       // not an Algerian domestic match — other gates decide
  if (kind === "supercup") return true;        // one-match final, always
  if (kind === "cup") {
    // v1: round is NOT in the feed text — big-vs-big only.
    // (v2: check KV algcup:sf / algcup:final written by cupsTick.)
    return isAlgBig7(home) && isAlgBig7(away);
  }
  // Ligue 1 — Tier B: both teams in the Big 7.
  // (Tier A: replace with a named-pair list — Clasico + 3 Algiers derbies.)
  return isAlgBig7(home) && isAlgBig7(away);
}
// owner rule 2026-11-20 (Momo: Saudi Pro League — only high-viewership matches):
// a Saudi league match posts ONLY if BOTH teams are big (derbies/clasicos).
// One-big does NOT post. Cup final = always (STEP 2, live 2026-11-20: isCupFinal
// via FotMob matchRound). Other cup rounds: big-vs-big.
const SAU_LG_RE = /^Saudi Pro League$/i;
const SAU_CUP_RE = /King'?s Cup|King Cup/i; // FotMob name unverified — v2 source check
// SAU_BIG4 is a historical name: it now holds SIX clubs. Qadsiah added
// 2026-11-21 (Momo approved 11:53 CET, Q10: add Qadsiah; deadline Fri 4 Dec
// 18:30 CET, Al-Nassr vs Qadsiah). Qadsiah 2nd,
// 28 pts (Hilal 30, Nassr 28, Ittihad 24, NEOM 22, Ahli 21). NEOM added
// 2026-11-24 (radical fix, audit 24 Nov — PROPOSED, needs Momo's approval).
// teamKey collapses hyphens, so "Al Qadsiah" covers "Al-Qadsiah" and
// "Al Qadisiyah" covers "Al-Qadisiyah" (two distinct keys: qadsiah/qadisiyah).
const SAU_BIG4 = ["Al-Hilal Saudi FC", "Al Hilal", "Al-Hilal", "Al Hilal SFC",
  "Al-Nassr", "Al Nassr", "Al Nassr FC", "Al-Ittihad FC", "Al Ittihad",
  "Al-Ahli Jeddah", "Al Ahli", "Al Ahli SFC",
  "Al-Qadsiah", "Al Qadsiah", "Al Qadisiyah",
  "NEOM", "Neom SC", "Neom"]; // 2026-11-24 (radical fix, audit 24 Nov — PROPOSED, needs Momo's approval): NEOM 8th in debut season 2025-26, 5th/6th in 2026-27 (22 pts) — same PIF-backed riser profile as Qadsiah when it was added. Caveat: ~140K followers, zero titles, zero history — sporting merit only.
const SAU_BIG4_K = keySet(SAU_BIG4);
const isSauBig = (n) => { const t = teamKey(n || ""); return !!t.k && !t.women && !t.youth && SAU_BIG4_K.has(t.k); };
// Keys on the LEAGUE STRING only — never on team names ("Al Ahli" collides with
// Egyptian "Al Ahly" and "Al Ahli Tripoli"; "Al Hilal" with "Al Hilal Omdurman").
// No actor check: the must-cover path carries actor "mustcover" and /manual
// carries "manual" — the distinct league string is the only reliable key.
function isSauDomestic(league, actor) {
  const L = String(league || "");
  if (SAU_CUP_RE.test(L)) return "cup";
  if (SAU_LG_RE.test(L)) return "l1";
  if (/^Pro League$/i.test(L) && String(actor || "").startsWith("saudi")) return "l1"; // 2026-11-20 (Step 4): the goalbot actor's league string is "Pro League", not "Saudi Pro League" — actor-gated so Belgium's Pro League can never match
  return "";
}
function sauImportantMatch(home, away, league, actor, opts) {
  const kind = isSauDomestic(league, actor);
  if (!kind) return true; // not a Saudi domestic match — other gates decide
  if (kind === "cup" && opts && opts.isFinal) return true; // STEP 2 (Momo 2026-11-20 "الجداد فقط"): King Cup final always passes, whatever the teams
  // League AND other cup rounds: both teams big.
  return isSauBig(home) && isSauBig(away);
}
// owner rule 2026-11-20 (Momo: Brazil Série A — only high-viewership matches):
// BOTH teams must be big; one-big posts nothing (goals AND FTs — above the FT exception).
// The brasil actor carries ~43% youth/regional noise (last-100: Série A 57) —
// the allowlist in toArabic() drops everything that is not Série A / senior Copa do Brasil.
// "Serie A" alone is ambiguous with Italy — the league branch needs the actor
// (must-cover carries "Brazilian Serie A", a distinct string, so it needs no actor check).
const BRA_LG_RE = /^Serie A$/i;
const BRA_CUP_RE = /^Copa do Brasil$/i; // exact match: "Copa do Brasil U20" must NOT pass
const BRA_BIG8 = ["Flamengo", "Corinthians", "Santos", "Palmeiras",
  "São Paulo", "Sao Paulo", "Vasco da Gama", "Vasco Da Gama",
  "Grêmio", "Gremio", "Atlético Mineiro", "Atletico Mineiro",
  "Atlético-MG", "Atletico-MG",
  "Botafogo",
  "Cruzeiro", "Fluminense"]; // owner 2026-11-24 (Momo): Botafogo added — 2024 Brasileirão + Libertadores champions; BOT–SAO 2026-11-23 missed every live event without it. Cruzeiro/Fluminense added 2026-11-24 (radical fix, audit 24 Nov — PROPOSED, needs Momo's approval): Cruzeiro 3rd in 2025 AND 2026, 11.1M followers (above the list's own ~7M cut); Fluminense 5th/4th, 10M followers, 2023 Libertadores winners. Name kept (now 11 clubs) to avoid churning every reference.
const BRA_BIG8_K = keySet(BRA_BIG8);
const isBraBig = (n) => { const t = teamKey(n || ""); return !!t.k && !t.women && !t.youth && BRA_BIG8_K.has(t.k); };
function isBraDomestic(league, actor) {
  const L = String(league || "");
  if (BRA_CUP_RE.test(L)) return "cup";
  if (/^Brazilian Serie A$/i.test(L)) return "l1";
  if (BRA_LG_RE.test(L) && String(actor || "").startsWith("brasil")) return "l1";
  return "";
}
function braImportantMatch(home, away, league, actor, opts) {
  const kind = isBraDomestic(league, actor);
  if (!kind) return true; // not a Brazil domestic match — other gates decide
  if (kind === "cup" && opts && opts.isFinal) return true; // STEP 2 (Momo 2026-11-20 "الجداد فقط"): Copa do Brasil final always passes, whatever the teams
  // League AND other cup rounds: both teams big.
  return isBraBig(home) && isBraBig(away);
}
// owner rule 2026-11-20 (Momo: Argentina Primera División — only high-viewership matches):
// BOTH teams must be big; one-big posts nothing (goals AND FTs — above the FT exception).
// No feed actor exists (ESPN + FotMob only). The FotMob name is "Liga Profesional"
// (round suffixes vary) — "Primera División" is CHILE on FotMob, never match it.
// Super cups are one-match finals: always (Algeria Super Cup precedent).
const ARG_SC_RE = /Supercopa Argentina|Supercopa Internacional|Trofeo de Campeones/i;
const ARG_CUP_RE = /^Copa Argentina$/i; // exact match; senior-cup string unverified live — v2 source check
const ARG_BIG6 = ["River Plate", "Club Atlético River Plate",
  "Boca Juniors", "Club Atlético Boca Juniors",
  "Racing Club", "Racing Club de Avellaneda",
  "Independiente", "Club Atlético Independiente",
  "San Lorenzo", "San Lorenzo de Almagro",
  "Estudiantes de La Plata", "Estudiantes La Plata",
  "Rosario Central", "Club Atlético Rosario Central",
  "Talleres", "Club Atlético Talleres", "Talleres de Córdoba"]; // 2026-11-24 (radical fix, audit 24 Nov — PROPOSED, needs Momo's approval): Rosario Central 2025 aggregate champions (66 pts), 1.83M followers (more than listed Estudiantes); Talleres 2.44M followers, runners-up 2023 AND 2024. Name kept (now 8 clubs) to avoid churning every reference.
const ARG_BIG6_K = keySet(ARG_BIG6);
const isArgBig = (n) => { const t = teamKey(n || ""); return !!t.k && !t.women && !t.youth && ARG_BIG6_K.has(t.k); };
function isArgDomestic(league, actor) {
  const L = String(league || "");
  if (ARG_SC_RE.test(L)) return "supercup";
  if (ARG_CUP_RE.test(L)) return "cup";
  if (/Liga Profesional/i.test(L)) return "l1";
  return "";
}
// 2026-11-26 (Momo: cover Boca–Rivadavia fully): a Clausura/Apertura PLAYOFF
// (knockout) tie passes on ONE big team — the regular season keeps both-big.
// The round string is "Clausura - 8th Finals" / "Quarter-finals" /
// "Semi-finals" / "Final" (FotMob tournamentStage, league suffix, or
// matchDetails matchRound). Regular-season strings ("Liga Profesional",
// "Liga Profesional - Clausura", "Argentine Liga Profesional de Fútbol")
// carry no round and stay both-big.
const ARG_PLAYOFF_RE = /\b(8th finals|quarter-?finals?|semi-?finals?|final)\b/i;
function isArgPlayoffRound(s) { return ARG_PLAYOFF_RE.test(String(s || "")); }
function argImportantMatch(home, away, league, actor, opts) {
  const kind = isArgDomestic(league, actor);
  if (!kind) return true; // not an Argentina domestic match — other gates decide
  if (kind === "supercup") return true; // one-match final, always
  if (kind === "cup" && opts && opts.isFinal) return true; // STEP 2 (Momo 2026-11-20 "الجداد فقط"): Copa Argentina final always passes, whatever the teams
  // 2026-11-26 (Momo: Boca–Rivadavia): a league PLAYOFF tie passes on ONE big
  // team — the round is in the league string (feed) or opts.isPlayoff (mustCover det).
  if (kind === "l1" && (isArgPlayoffRound(league) || (opts && opts.isPlayoff)) && (isArgBig(home) || isArgBig(away))) return true;
  // League AND other cup rounds: both teams big.
  return isArgBig(home) && isArgBig(away);
}
// owner rule 2026-11-20 (Momo: Egypt — only high-viewership matches; BOTH-BIG
// only, decided 2026-11-21 00:01 CET):
// Live source = FotMob (verified 2026-11-20: Egyptian Premier League + Cup in the day
// bundle; no actor, ESPN dead). The FotMob path keys the league + cup via the fmLgKey guard
// ("Premier League" + ccode EGY -> egy.1, "Cup" + ccode EGY -> egy.cup; LG_EN ->
// "Egyptian Premier League" / "Egypt Cup"), so this branch fires for both. The league
// string is the LG_EN form — never the bare FotMob "Premier League" (every country's
// league is "Premier League" there, and the feed text carries no league id / country
// code to disambiguate it). The cup string is distinct ("Egypt Cup" / "Egyptian Cup" /
// "كأس مصر") for the same reason.
// League AND other cup rounds: big-vs-big (Al Ahly / Zamalek / Pyramids — the Egypt
// Big 3; note teamKey("El Ahly SC") is "el ahly", NOT "al ahly", so
// the spelling is listed explicitly). Cup final always = STEP 2 (isFinal).
const EGY_CUP_RE = /Egypt(?:ian)? Cup|كأس مصر/i;
const EGY_LG_RE = /^Egyptian Premier League$/i; // LG_EN form only — never bare "Premier League"
const EGY_BIG3 = ["Al Ahly", "Al Ahly SC", "El Ahly SC", "Zamalek", "Zamalek SC", "Pyramids", "Pyramids FC"];
const EGY_BIG3_K = keySet(EGY_BIG3);
const isEgyBig = (n) => { const t = teamKey(n || ""); return !!t.k && !t.women && !t.youth && EGY_BIG3_K.has(t.k); };
function isEgyDomestic(league, actor) {
  const L = String(league || "");
  if (EGY_CUP_RE.test(L)) return "cup";
  if (EGY_LG_RE.test(L) || /^الدوري المصري$/.test(L)) return "l1";
  return "";
}
function egyImportantMatch(home, away, league, actor, opts) {
  const kind = isEgyDomestic(league, actor);
  if (!kind) return true; // not an Egypt domestic match — other gates decide
  if (kind === "cup" && opts && opts.isFinal) return true; // STEP 2: Egypt Cup final always passes, whatever the teams
  return isEgyBig(home) && isEgyBig(away); // league + other cup rounds: big-vs-big
}
// STEP 2 scope (Momo 2026-11-20 "الجداد فقط"): ONLY the four new leagues'
// cups — Saudi King Cup, Brazil Copa do Brasil, Argentina Copa Argentina,
// Egypt Cup. Algeria Cup is NOT here (Tier B: big-vs-big, the final is
// covered by the CX champion card). FA Cup etc. never match.
function isNewLeagueCup(league, actor) {
  return isSauDomestic(league, actor) === "cup" || isBraDomestic(league, actor) === "cup" || isArgDomestic(league, actor) === "cup" || isEgyDomestic(league, actor) === "cup";
}
let TOP_AR = null, POP_AR = null, ALGM_AR = null;
const arSet = (L) => new Set(L.map((x) => teamLookup(x)).filter(Boolean));
function teamIn(n, K, which) { // exact identity: normalized key, or the same dictionary Arabic name; women / youth / reserve sides never
  if (!n) return false; const t = teamKey(n); if (t.women || t.youth || !t.k) return false;
  if (/\b(ii|b|c|castilla|atletic|atletico b|next gen|primavera|reserves?|u\d\d)$/.test(t.k) && !K.has(t.k)) return false;
  if (K.has(t.k)) return true;
  if (which === "top") TOP_AR = TOP_AR || arSet(TOP_TEAMS); else if (which === "pop") POP_AR = POP_AR || arSet(POP_TEAMS); else ALGM_AR = ALGM_AR || arSet(ALG_MEGA);
  const a = teamLookup(n); return !!a && (which === "top" ? TOP_AR : which === "pop" ? POP_AR : ALGM_AR).has(a);
}
const isTopTeam = (n) => teamIn(n, TOP_K, "top");
const isTopMatch = (h, a) => isTopTeam(h) || isTopTeam(a);
const isPopTeam = (n) => teamIn(n, POP_K, "pop");
const isAlgMega = (n) => teamIn(n, ALGM_K, "alg");
// Bluesky first line -> TOP? (teams from parseScore; regex fallback only when the line cannot be parsed)
function topLine(line, card) {
  if (card && card.homeEn) return isTopMatch(card.homeEn, card.awayEn);
  const sc = parseScore(String(line || "").replace(/\s\((?!agg)[^)]*\)/g, ""));
  if (sc) return isTopMatch(sc.home, sc.away);
  return TOP_RE.test(String(line || ""));
}

// (C) daily cap counter: a reserved slot is given back when nothing went out (guard_block / dup_block / quota_skip / plan_block,
//     dup_event, Make cap). Before: pday:2026-10-27 read 27 with ~16 real posts (12 guard blocks + 4 dup events counted tonight).
let CAP_K = "";
async function capUndo(env) {
  const k = CAP_K; CAP_K = ""; if (!k) return;
  try { const n = parseInt((await env.STATE.get(k)) || "0"); if (n > 0) await env.STATE.put(k, String(n - 1), { expirationTtl: 172800 }); } catch {}
}

// (C) unknown competition names (Bluesky league strings) -> omitted instead of a Latin word that the guard blocks (lost post).
let LG_UNMAPPED = ""; const LG_SEEN = new Set();
const LG_MORE = { "League Cup": "كأس الرابطة الإنجليزية", "EFL Cup": "كأس الرابطة الإنجليزية", "Carabao Cup": "كأس الرابطة الإنجليزية", "FA Cup": "كأس الاتحاد الإنجليزي",
  "Community Shield": "درع المجتمع الإنجليزي", "FA Community Shield": "درع المجتمع الإنجليزي", "DFB Pokal": "كأس ألمانيا", "DFB-Pokal": "كأس ألمانيا",
  "DFL Supercup": "كأس السوبر الألماني", "DFL-Supercup": "كأس السوبر الألماني", "Super Cup": "", "Copa del Rey": "كأس ملك إسبانيا", "Supercopa": "كأس السوبر الإسباني",
  "Supercopa de Espana": "كأس السوبر الإسباني", "Supercopa de España": "كأس السوبر الإسباني", "Coppa Italia": "كأس إيطاليا", "Supercoppa": "كأس السوبر الإيطالي",
  "Supercoppa Italiana": "كأس السوبر الإيطالي", "Coupe de France": "كأس فرنسا", "Trophée des Champions": "كأس السوبر الفرنسي", "Trophee des Champions": "كأس السوبر الفرنسي",
  "UEFA Super Cup": "كأس السوبر الأوروبي", "CAF Super Cup": "كأس السوبر الإفريقي", "Algerian Cup": "كأس الجزائر", "Algeria Cup": "كأس الجزائر", "Algerian Super Cup": "كأس السوبر الجزائري",
  "Gulf Cup of Nations": "كأس الخليج العربي", "Kirin Cup": "كأس كيرين", "CONCACAF Nations League": "دوري أمم الكونكاكاف", "UEFA Conference League": "دوري المؤتمر الأوروبي",
  "Club World Cup": "كأس العالم للأندية", "FIFA Club World Cup": "كأس العالم للأندية", "Intercontinental Cup": "كأس القارات للأندية", "FIFA Intercontinental Cup": "كأس القارات للأندية", "Copa do Brasil": "كأس البرازيل", "Copa Argentina": "كأس الأرجنتين", "King's Cup": "كأس الملك", "King Cup": "كأس الملك", "Egypt Cup": "كأس مصر", "Egyptian Premier League": "الدوري المصري" };

// ===================== (B) FEED PLAN — SHADOW MODE (FEED_PLAN = false | shadow | true) =====================
// work/best-times/SPACING_ANALYSIS.md §4. Shadow = publishes exactly as today and logs what the rule WOULD do (hold / merge / supersede, when).
// Fixes of §3 are in the design: max hold never overrides quiet hours (1); albums are seen too (2: publishAlbum + send2); nothing is gated
// at publish time, the live version enqueues (3); per kind: cxqual/qualified/champion never (4); per-item ready time (5); reel times from the
// QuotaDO reel list = every reel publisher (6); release times aligned to the table2 tick :10/:25/:40/:55 (7); fixed TOP matching (8);
// mega windows from the 07:00 fixture fetch, not from lineup cards (9); Friday Jumu'ah hold (11); Ramadan flag KAHWA_RAMADAN (12); merge logged (13).
// State: STATE key fp:shadow {v:{last, q[]}, log[]} (DO store, one get + one put per flush), fp:day:<Algiers ymd> mega windows.
// Nothing here can stop or delay a post: it runs AFTER the tick (fpFlush), wrapped in try/catch.
const FP = { gap: 30, afterReel: 15, beforeReel: 10, slots: [11 * 60 + 35, 13 * 60], slotsFri: [11 * 60 + 35, 15 * 60], fixedReels: [9 * 60, 11 * 60 + 35, 13 * 60],
  fixedReelsFri: [9 * 60, 11 * 60 + 35, 15 * 60], maxHold: 60, maxHoldCupmap: 30, quiet: [30, 10 * 60 + 30], quietRamadan: [150, 10 * 60 + 30], friday: [12 * 60 + 20, 13 * 60 + 50],
  half1: [0, 47], half2: [62, 110], tickMod: 10 };
const FP_NU = new Set(["table2", "scorers", "cxgroup", "cxround", "round_album", "cupmap", "calalbum", "spotlight"]); // non-urgent kinds
const FP_LIVE_ONLY = new Set(["calalbum", "spotlight"]); // gateway albums: SchedDO places them; the rule only adds the mega-half check
const fpIsNU = (kind) => FP_NU.has(kind);
let FP_PENDING = [], FP_SUB = "";
const fpMin = (ms) => dzHM(ms);
const fpDow = (ms) => new Date(ms + 3600000).getUTCDay();
function fpQuiet(ms, ramadan) { const m = fpMin(ms), q = ramadan ? FP.quietRamadan : FP.quiet; return m >= q[0] && m < q[1]; }
function fpQuietEnd(ms, ramadan) { const q = ramadan ? FP.quietRamadan : FP.quiet, d = new Date(ms + 3600000); d.setUTCHours(Math.floor(q[1] / 60), q[1] % 60, 0, 0); return d.getTime() - 3600000; }
function fpMegaAt(ms, mega) { for (const e of mega || []) { const m = (ms - e.ko) / 60000; if ((m >= FP.half1[0] && m < FP.half1[1]) || (m >= FP.half2[0] && m < FP.half2[1])) return e; } return null; }
function fpReels(ms, lastReel) { // known reel times around ms: fixed slots of that Algiers day + the last real reel (QuotaDO)
  const fri = fpDow(ms) === 5, d0 = ms - fpMin(ms) * 60000 - (new Date(ms).getUTCSeconds() * 1000 + new Date(ms).getUTCMilliseconds());
  const L = (fri ? FP.fixedReelsFri : FP.fixedReels).map((m) => d0 + m * 60000); if (lastReel) L.push(lastReel); return L;
}
function fpAlign(ms, exact) { if (exact) return ms; let t = Math.ceil(ms / 60000) * 60000; while (new Date(t).getUTCMinutes() % 15 !== FP.tickMod) t += 60000; return t; }
function fpMegaFrom(events) { // events [{ko(ms), home, away, final?, lg?}] -> mega matches (§4.2): TOP-vs-TOP, any big Algerian club / Algeria NT, a final, Ahly-Zamalek / Raja-Wydad
  const out = [];
  for (const e of events || []) {
    if (!e || !e.ko || !e.home || !e.away || isBanned(`${e.home} ${e.away}`)) continue;
    let why = "";
    if (isTopTeam(e.home) && isTopTeam(e.away)) why = "top-vs-top";
    else if (isAlgMega(e.home) || isAlgMega(e.away)) why = "algeria";
    else if (e.final) why = "final";
    else { const a = [teamLookup(e.home), teamLookup(e.away)].sort().join("|"); if (a === ["الأهلي المصري", "الزمالك"].sort().join("|") || a === ["الرجاء", "الوداد"].sort().join("|")) why = "arab-derby"; }
    if (why) out.push({ ko: e.ko, h: e.home, a: e.away, why });
  }
  return out;
}
// one decision. item {key, kind, lg, ready}; v {last, q:[{key,kind,lg,ready,due}]}; ctx {mega[], lastReel, ramadan}
function fpPlan(item, v, ctx = {}) {
  const ready = item.ready, reasons = new Set(), live = FP_LIVE_ONLY.has(item.kind), exact = live;
  const maxHold = item.kind === "cupmap" ? FP.maxHoldCupmap : FP.maxHold;
  const q = (v.q || []).filter((x) => x.due > ready);
  if (item.kind === "table2" && /prov/.test(item.sub || "") && q.some((x) => x.lg === item.lg && x.kind === "round_album")) return { due: null, reasons: ["superseded"], supersede: q.find((x) => x.lg === item.lg && x.kind === "round_album").key };
  if (!live) { const m = q.find((x) => !FP_LIVE_ONLY.has(x.kind) && x.kind !== "cupmap"); if (m && item.kind !== "cupmap") return { due: m.due, reasons: ["merge"], merge: m.key, delay: Math.round((m.due - ready) / 60000) }; }
  let t = fpAlign(ready, exact), maxRel = false;
  for (let i = 0; i < 400; i++) {
    if (fpQuiet(t, ctx.ramadan)) { reasons.add("quiet"); t = fpAlign(fpQuietEnd(t, ctx.ramadan), exact); continue; } // quiet hours always win (even over max hold)
    { const mF = fpMin(t); if (fpDow(t) === 5 && mF >= FP.friday[0] && mF < FP.friday[1]) { reasons.add("friday"); t = fpAlign(t + (FP.friday[1] - mF) * 60000, exact); continue; } } // Jumu'ah: like quiet hours, never released early
    if (t - ready >= maxHold * 60000) { if (reasons.size && !reasons.has("quiet") && !reasons.has("friday")) { maxRel = true; reasons.add("maxhold_release"); } break; }
    let block = "";
    const mg = fpMegaAt(t, ctx.mega);
    if (mg) block = "mega:" + mg.h + " - " + mg.a;
    else if (!live) {
      const m = fpMin(t), fri = fpDow(t) === 5;
      if (v.last && t - v.last < FP.gap * 60000 && t >= v.last) block = "gap";
      else if (fpReels(t, ctx.lastReel).some((r) => r <= t && t - r < FP.afterReel * 60000)) block = "after_reel";
      else if ((fri ? FP.slotsFri : FP.slots).some((s) => m >= s - FP.beforeReel && m < s)) block = "before_reel";
    }
    if (!block) break;
    reasons.add(block.startsWith("mega") ? "mega" : block); if (block.startsWith("mega")) reasons.add(block);
    t = exact ? t + 5 * 60000 : fpAlign(t + 60000, false);
  }
  return { due: t, reasons: [...reasons], delay: Math.round((t - ready) / 60000), maxRelease: maxRel };
}
function fpNote(kind, key, extra = {}) { if (FP_PENDING.length < 30) FP_PENDING.push({ kind, key: String(key || "").slice(0, 80), ready: Date.now(), ...extra }); }
async function fpFlush(env) { // after the tick: decide + log every pending non-urgent post (shadow), never throws
  if (env.FEED_PLAN !== "shadow" && env.FEED_PLAN !== "true") { FP_PENDING = []; return null; }
  const P = FP_PENDING.splice(0); if (!P.length) return null;
  try {
    const S = JSON.parse((await env.STATE.get("fp:shadow")) || "null") || { v: { last: 0, q: [] }, log: [] };
    const day = JSON.parse((await env.STATE.get("fp:day:" + t2ymdDZ(P[0].ready))) || "null");
    let lastReel = 0; try { const r = await quotaDO(env, { op: "status", kind: "reel", prefix: "q24:", max: QUOTA_MAX }); lastReel = r.last || 0; } catch {}
    const ctx = { mega: day ? day.mega : [], lastReel, ramadan: env.KAHWA_RAMADAN === "true" };
    for (const it of P) {
      S.v.q = (S.v.q || []).filter((x) => x.due > it.ready - 6 * 3600000);
      const d = fpPlan(it, S.v, ctx);
      if (d.due && !d.merge) { if (!FP_LIVE_ONLY.has(it.kind)) S.v.last = Math.max(S.v.last || 0, d.due); S.v.q.push({ key: it.key, kind: it.kind, lg: it.lg || "", ready: it.ready, due: d.due }); }
      S.log.unshift({ t: new Date(it.ready).toISOString(), kind: it.kind, sub: it.sub || "", lg: it.lg || "", key: it.key, act: d.supersede ? "would_drop" : d.merge ? "would_merge" : d.delay > 0 ? "would_hold" : "same",
        due: d.due ? new Date(d.due).toISOString() : null, delay: d.delay || 0, why: d.reasons, merge: d.merge || null, supersede: d.supersede || null, fixtures: !!day });
    }
    S.v.q = S.v.q.slice(-20); S.log = S.log.slice(0, 300);
    await env.STATE.put("fp:shadow", JSON.stringify(S), { expirationTtl: 30 * 86400 });
    return S.log.slice(0, P.length);
  } catch (e) { return { err: String(e).slice(0, 120) }; }
}
async function fpDaily(env, now = Date.now()) { // 07:00 Algiers: today's fixtures -> mega windows (fp:day) + big-match day for the story plan
  const ymdDZ = t2ymdDZ(now), ev = [];
  const L = [...ESPN_LG.filter((x) => !x.src).map((x) => x.k), "esp.copa_del_rey", "eng.league_cup", "eng.fa", "ger.dfb_pokal", "ita.coppa_italia", "fra.coupe_de_france", "fifa.friendly", "fifa.worldq.caf", "caf.nations"];
  for (const lg of L) {
    try { const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${ymdDZ}`, EH)).json();
      for (const e of j.events || []) { const cs = e.competitions?.[0]?.competitors || [], h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
        const ko = Date.parse(e.date); if (t2ymdDZ(ko) !== ymdDZ) continue;
        const slug = String(e.season?.slug || e.competitions?.[0]?.type?.slug || "");
        ev.push({ ko, home: h?.team?.displayName, away: a?.team?.displayName, lg, final: /^finals?$/.test(slug) || CUP_FINAL_RE.test(slug) }); } } catch {}
  }
  try { for (const e of await tsdbEvents(env, ymd(new Date(now)), 3600)) if (e.home && e.away && e.date) ev.push({ ko: Date.parse(e.date), home: e.home, away: e.away, lg: "alg" }); } catch {}
  const mega = fpMegaFrom(ev), big = ev.some((e) => isTopMatch(e.home, e.away));
  if (big) await spBig(env);
  await env.STATE.put("fp:day:" + ymdDZ, JSON.stringify({ t: new Date(now).toISOString(), n: ev.length, big, mega }), { expirationTtl: 3 * 86400 });
  return { n: ev.length, big, mega };
}
async function fpReport(env) {
  const S = JSON.parse((await env.STATE.get("fp:shadow")) || "null") || { log: [] };
  const today = t2ymdDZ(Date.now()), day = JSON.parse((await env.STATE.get("fp:day:" + today)) || "null");
  const byDay = {};
  for (const l of S.log || []) { const d = t2ymdDZ(Date.parse(l.t)); const b = byDay[d] || (byDay[d] = { items: 0, held: 0, held45: 0, merged: 0, dropped: 0, maxDelay: 0, actualInQuiet: 0, megaHolds: 0 });
    b.items++; if (l.act === "would_hold") b.held++; if (l.delay > 45) b.held45++; if (l.act === "would_merge") b.merged++; if (l.act === "would_drop") b.dropped++;
    b.maxDelay = Math.max(b.maxDelay, l.delay || 0); if ((l.why || []).includes("quiet")) b.actualInQuiet++; if ((l.why || []).includes("mega")) b.megaHolds++; }
  return { mode: env.FEED_PLAN || "false", params: FP, nonUrgentKinds: [...FP_NU], today: { ymd: today, fixtures: day ? { n: day.n, big: day.big, mega: (day.mega || []).map((m) => ({ ko: new Date(m.ko).toISOString(), m: m.h + " - " + m.a, why: m.why })) } : null },
    passCriteria: "0 urgent affected (urgent never logged) · <=1 item/day held >45 min · 0 would-be posts in quiet hours (by construction) · 0 cap drops caused by the hold",
    byDay, queue: (S.v && S.v.q) || [], log: (S.log || []).slice(0, 80) };
}

export const setReach = (v) => { REACH_ON = !!v; };
export const setAfViaRelay = (v) => { AF_VIA_RELAY = !!v; }; // test hook for the AF relay flip (2026-11-21) — live flip is the AF_VIA_RELAY const (flipped true 2026-11-23)
export { tgNorm, tgChoose, tgRetag, tgSplit, tgIndex, tagsValidate, tagsSelftest, tagsLoad, tagsRoute, tagsState, tagsReset, tagsSet, TAGS_SEED, TG_LATIN_ALLOW, kvbReset, hasBait, reachClean, kvFlush, guardFlush, guardLog, foRecord, foEvaluate, kvCacheClear, KV_LIMITS, KV_GW_RESERVE, CAF_LG, CAF_LG_NAMES, CAF_LOGO_KEYS, CAF_OFFICIAL, cafEmbL, cafMarkL, cafLayerId, cxLogoL, xl, xurlBig, csz, CARD_AR_F, CARD_COMP_F, isTopTeam, isTopMatch, isPopTeam, topLine, popular, leagueAr, capUndo, fpPlan, fpMegaFrom, fpFlush, fpNote, fpDaily, fpReport, fpQuiet, fpAlign, fpIsNU, FP, TOP_RE, send2, publishAlbum, albDrain, albQueue, holdUntil, capAllowed, dayCap, threeClockOk, luKey, t2Publish, t2RoundAlbum, scorersCapture, dzHM, asList, crestFor, crestMatch, crestList, crestFotmob, fmBadgeId, FM_BADGE_SEED, FM_BADGE_ALIAS, cardCrests, nmReview, crestLayers, NAT_ISO, sha16, claimOnce, claimMany, unclaim, unclaimAll, evKey, evClaimTtl, evGoalMinKey, evMinKey, minScorerKey, claimMinKeys, zernioFind, ytRun, fixturesRun, onThisDayRun, spHandle, spDecide, spFresh, postStory, storyDrain, ftStar, playerPk, ppLayers, portraitFor, getLastSc, SP, spDO, isBanned, uaeOk, uaeLive, wrapState, kcHandle, kvUsage, KV_ONLY, _setBanUae, run, bufferPost, bufferPost0, zernioPost, woopPost, shapelessPost, hermosoPost, classifyFbErr, pubHealth, cxSetBudget, cxFmCrest, cupsTick, cxActive, cxGroupTick, cxRoundTick, cxFinalTick, cxFinalPost, cxRoundTies, cxMatchCard, cxMatchLayers, cxStandings, cxCards, cxGroupLayers, cxChain, cxNames, cxWikiBoxes, cxClinched, cxCrestPrep, cxPrep, cxComps, CX_GROUPS, CX_ROUNDS, CX_FINALS, CUPS_WIN, bracketRun, cupDay, cupRun, cupNote, cupSide, roundAr, table2Tick, standingsRun, stRoundGate, stTableSig, stPlayoffStage, stPlayoffKey, stPlayoffParseLeague, stZoneKey, t2Form, t2Standings, t2Layers, t2Render, t2Caption, T2_COMPS, TEAMS, TEAMS_EXTRA, NM_DROP, teamKey, playerKey, toArabic, HT_RESUME_LINE, resolve, resolveCheap, EMERALD_ON, emeraldCardUrl, VAR_CARD, varCardUrl, emeraldStatsCardUrl, emeraldFixtureCard, emeraldLineupLayers, emeraldLineupsUrl, emeraldEndroundCard, endroundZonesFromNotes, endroundPayload, endroundPayloadFromT2, endroundArNames, endroundForm, endroundCrest, t2LeagueGames, ENDROUND_RENDER_URL, ENDROUND_ZONES, ENDROUND_BASE, cardImageFor, xurlSplit, cardUrl, firstGoodImage, scorersBlock, goalInfo, espnScorersFallback, fotmobScorersByTeams, verifyFeedGoal, verifyEspnGoal, feedGoalMark, verifyGoalDecide, verifyFtDecide, verifyFeedFt, verifyFeedKo, verifyKoDecide, koDropKey, koDropMark, koDroppedFor, fixtureTruthDecide, fixtureTruth, koVerdict, mappingHealth, mappingHealthTick, COVERED_LG_PROBES, postFixtureRecord, phantomAudit, verifyAfGoal, afGoalDecide, afFindFixture, afLeagueForFm, afTeamMatch, afFetch, afFixtures, feedLeagueKey, fmFindMatch, fmClock, goalMin, fmMinStr, fmEventTime, parseScore, fmScorersFrom, tr, pl, teamLookup, playerLookup, guardText, guardImageUrl, translitName, phonOK, resolveNames, goodAr, NON_ARABIC_LETTERS, PLAYERS_AR, isBadScorer, tagify, bigTeam, coachOf, badCoachName, groupedLines, POSRANK, POSGRP_AR, koDtLine, espnStatsFor, fmStatsFrom, verifyFtStats, statsCardUrl, statsScorerLayout, fifaRankingFetch, fifaRankingFetchFifa, fifaRankingFetchWiki, fifaIsoDate, fotmobReferee, refereeLine, fmStartedSet, FM_LG, fmMatchLeagues, fmLgKey, fmLiveRecs, fmFinishedRecs, fmDetails, fmKoEvent, FM_FT_ONLY, rankingCardUrl, rankingCaption, rankingTick, rankingSeed, uefaPotwParse, uefaPotwFetch, fmTotwSlot, fmTotwPick, fmTotwFromDetails, awardsRound, potwCaption, totwCaption, potwCardUrl, totwCardUrl, awardsTick, AWARDS_AR, fifaRowAr, fifaDateStr, kickoffTick, koDecide, koGatePass, koArgPlayoff, PLAYOFF_KO_MAX_AGE_MS, logTickSkips, lineupKoWatch, gateDropReason, koCaption, koFetchDay, t2Day, espnEvents, fotmobDay, fotmobEvents, koKey, koSharedKey, koFmKey, koPublish, fmLineupsFrom, fmLineupsByTeams, fmUnavailableNames, lineupRun, mustCoverTick, mcPublish, mcGoalKey, mcRedKey, isRedCard, isSecondYellow, postedGoalMinutes, applyPostedMinutes, postedGoalKey, mcRetractCheck, mcGoalIdxAppend, mcGoalKeyParts, mcGoalScore, mcWrite, mcGet, mcDay, truthBlockKeyFm, truthBlockKeyPair, truthBlockWrite, isBlocked, trustGet, trustDec, trustBump, trustReset, TRUTH_BLOCK_TTL, TRUTH_TRUST_START, TRUTH_DROP_STATES, TRUTH_HOLD_STATES, concacafImportantNow, isSauDomestic, sauImportantMatch, isBraDomestic, braImportantMatch, isArgDomestic, argImportantMatch, isEgyDomestic, egyImportantMatch, isNewLeagueCup, isCupFinal, cupFinalRound, isEgyBig, isBraBig, isArgBig, isArgPlayoffRound, isAlgBig7, isSauBig, LG_EN, makeAccept, extractFbPostId, bumpOkDay, foPost, manualFtTick, manualRound, AMPUTEE_WC, NBA_AR, NBA_CARD_SUMMARY, NBA_CARD_MATCH, nbaFetchDay, nbaPhase, nbaSummaryTick, nbaGameTick, nbaCardUrl, nbaParseEvent, nbaSummaryCaption, nbaGameCaption, nbaSeriesLine, cleanTeamAr, LR, feedJob, feedSplitTick, feedSelfUrl, feedCallSelf, feedHasTransport, feedWatchdogStale, feedAuthOk, FEED_SPLIT_STALE_MS, FEED_SPLIT_TIMEOUT_MS, d1On, d1ClaimOne, d1ClaimMany, d1MarkGoal, d1MarkClaim, d1Unclaim, d1ClaimGet, d1PostedTriples, d1PostedTriplesAll, d1ClaimGetAny, d1RoundGet, d1RoundPut, d1RoundPutSafe, d1RoundPosted, d1SnapGet, d1GuardInsert, d1GuardRead, d1Cleanup, d1Reconcile, d1Backfill, d1NoteFallback, d1FbAdd, d1FbList, d1FbClear, D1_FB_KEY };
export const getCard = () => CARD;
export const setClaimCrit = (v) => { CLAIM_CRIT = !!v; };
export const getKvLvl = () => KV_LVL;
export const setDoQPct = (v) => { DO_Q_PCT = +v || 0; DO_Q_AT = Date.now(); }; // DO RADICAL (2026-11-19): test hook — set the DO-usage signal directly
export const getDoLvl = () => doLvl();
export const getDoQPct = () => DO_Q_PCT;
export const resetKvFlushAt = () => { KV_FLUSH_AT = 0; }; // DO RADICAL (2026-11-19): test hook — reset the kvFlush stats throttle
export const getLastVia = () => LAST_VIA;
export const getLast = () => LAST_SC;

// UAE toggle wrappers: the relaxed ban never leaks past the Asian Cup function that set it
async function run(...a) { try { return await run__0(...a); } finally { BAN_UAE_NT = false; } }
async function cupRun(...a) { try { return await cupRun__0(...a); } finally { BAN_UAE_NT = false; } }
async function bracketRun(...a) { try { return await bracketRun__0(...a); } finally { BAN_UAE_NT = false; } }
async function cxGroupTick(env, C, ...a) { BAN_UAE_NT = uaeOk(env, C && (C.id || C.lg)); try { return await cxGroupTick__0(env, C, ...a); } finally { BAN_UAE_NT = false; } }
async function cxCupJob(env, j, ...a) { BAN_UAE_NT = uaeOk(env, j && j.C && j.C.k); try { return await cxCupJob__0(env, j, ...a); } finally { BAN_UAE_NT = false; } }
