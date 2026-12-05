import { ENABLED, importLocale, LANGS, langTag, type Lang } from "./langs";
import type { ClaimKind } from "./types";

/**
 * UI dictionary: every user-facing string, one WHOLE string per language.
 * Never build a sentence or label by concatenating translated fragments —
 * templates only interpolate names/numbers into slots the string was
 * designed around (predicate-final in Turkish, so no suffix ever attaches
 * to an inserted name).
 *
 * English is built in; every other language lives in lib/locales and is
 * loaded on demand (loadLocale), reading English until it arrives.
 *
 * Pure module (no "use client") — safe to import from server code.
 */

export type { Lang } from "./langs";

const en = {
  "hero.title": "Who's right? Settle it.",
  "hero.titleLine1": "Who's right?",
  "hero.titleLine2": "Settle it.",
  "hero.eyebrow": "Three independent judges · Judges never see names",
  "hero.lead":
    "Tell us what the fight is about. Three AI judges each make the call on their own, and the confidence score shows how much they agree.",
  "input.label": "The argument",
  "input.labelTwoSided": "Your side",
  placeholderTwoSided: "What happened, from where you stand?",
  placeholder: "What happened? Who says what, and why?",
  getVerdict: "Get the verdict",
  "judging.close": "Close",
  "thinking.eyebrow": "What the judges are doing",
  "thinking.read": "Reading both sides and giving each its best shot…",
  "thinking.label": "Sorting each claim into fact, value, definition or logic…",
  "thinking.dig": "Digging down to bedrock…",
  "thinking.reach": "Finding what each side really stands on…",
  "thinking.crux": "Hunting for the crux…",
  "thinking.judges": "Three judges deciding, each on their own…",
  "thinking.votes": "Counting the votes…",
  "thinking.helper": "Give it a minute.",
  "thinking.finish": "Closing in on the crux…",
  "thinking.stillJudging": "Still working…",
  "thinking.ready": "Verdict's ready.",
  "story.names": "Taking the names out, so nobody's judged by who they are",
  "story.facts": "A separate checker looks up the facts on the web",
  "story.judges": "Three judges each get their own copy of the case",
  "story.bothSides": "Each one makes the best case for both sides first",
  "story.crux": "Finding the point the whole thing turns on",
  "story.ruling": "Each judge rules alone, without seeing the others",
  "story.count": "Counting the votes",
  "story.closeCall": "It's close, so more judges look at it fresh",
  "story.agree": "{n} of {total} judges agree",
  "story.split": "The judges are split",
  "verdict.win": "{name} is right",
  "verdict.winSelf": "You're right",
  "verdict.split": "Split decision",
  "verdict.conditional": "It depends on your values",
  "verdict.dissolved": "Same word, different meanings",
  "verdict.tooClose": "Too close to call",
  "lean.title": "Forced ruling: {name} is more right",
  "lean.titleSelf": "Forced ruling: you're more right",
  "lean.majority": "The judges leaned this way {for}–{against}.",
  "lean.tie": "Even when pushed to pick, the judges split down the middle.",
  splitWin: "{name} is right:",
  splitWinSelf: "You're right about this:",
  ifPrefix: "If",
  "badge.factual": "Factual dispute",
  "badge.logical": "Logical dispute",
  "badge.definitional": "Definitional dispute",
  "badge.values": "Values dispute",
  "badge.mixed": "Mixed dispute",
  "kind.fact": "fact",
  "kind.value": "value",
  "kind.definition": "definition",
  "kind.logic": "logic",
  bedrock: "🪨 Bedrock",
  why: "Why",
  cruxShort: "⚡ The crux",
  cruxTitle: "⚡ The crux: what this is really about",
  mapTitle: "The argument, down to bedrock",
  factsTitle: "Facts this verdict leans on (go check them)",
  bestPointTitle: "🤍 The other side's best point",
  share: "📤 Share",
  copyLink: "🔗 Copy link",
  copied: "✓ Link copied",
  shareText: "We let the judges settle it. See who won.",
  copyPrompt: "Copy this link:",
  judgeAnother: "Settle another one",
  "judgesVoted.one": "1 independent AI judge voted:",
  "judgesVoted.other": "{n} independent AI judges voted:",
  "translate.loading": "Translating…",
  "translate.from.en": "Translated from English",
  "translate.from.tr": "Translated from Turkish",
  "translate.failed": "Couldn't translate.",
  "translate.toggle": "Verdict language",
  "vote.split": "split",
  "vote.conditional": "depends",
  "vote.dissolved": "word mix-up",
  refusedNote: "The AI sat this one out.",
  demoNote: "🎭 Demo mode: no AI key set up, so this is a sample verdict",
  "trial.survived": "Objection overruled: the ruling held.",
  "trial.uncertain": "⚠️ The other side's lawyer objected, and the objection left real doubt about this ruling",
  "trial.overturned": "⚠️ Objection sustained: the ruling stands, but the other side's strongest objection seriously weakens it",
  "trial.minor": "🛡️ The other side's lawyer made a fair point, but the ruling holds",
  "trial.whatWasTested": "The objection",
  "trial.attackPrefix": "Objection:",
  "trial.refereePrefix": "Why:",
  "trial.mixedNote": "This is a mixed dispute: part facts, part values or word meanings, so a clean win is harder to defend.",
  confidence: "Confidence {n} of {total}",
  verdictAria: "Verdict: {label}",
  "party.a": "Party A",
  "party.b": "Party B",
  "party.c": "Party C",
  "party.d": "Party D",
  "party.youLabel": "{label} (you)",
  you: "You",
  "shared.cta": "Settle your own argument →",
  errorFallback: "Something went wrong. Mind trying again?",
  "error.not_configured":
    "The judge isn't set up yet. Try again later.",
  "error.quota": "The judges have used up their AI quota for now. Try again in a few minutes.",
  "error.unavailable": "We can't reach the judges right now. Give it a minute and try again.",
  "error.too_short": "That's a bit thin. Tell us more about the argument.",
  "error.too_long": "That's a lot! Keep it under 6000 characters.",
  "error.invalid": "That request didn't look right.",
  "error.rate_limited": "Order in the court! You've hit the limit for now. Try again in {wait}.",
  "error.daily_cap":
    "The court's closed for today. It's heard all the arguments it can take. Back in {wait}.",
  "error.captcha_failed": "We couldn't tell if you're human. Try the check again, then send it.",
  "wait.moment": "a few minutes",
  "wait.minute": "1 minute",
  "wait.minutes": "{n} minutes",
  "wait.hour": "1 hour",
  "wait.hours": "{n} hours",
  "refused.headline": "The AI wouldn't weigh in on this one",
  "refused.crux": "The AI's safety filter stopped this one.",
  "refused.bestPoint": "Try putting it another way.",
  "refused.claim": "Skipped",
  "nav.skip": "Skip to content",
  "nav.home": "Judge home page",
  "examples.label": "Try one:",
  "example.hotdog.label": "🌭 Is a hot dog a sandwich?",
  "example.hotdog.text":
    "My friend Sam says a hot dog is a sandwich: it's a filling inside sliced bread, end of story. I say it's its own thing. Nobody orders a sandwich and expects a hot dog, and no menu lists it under sandwiches.",
  "example.tomato.label": "🍅 Is a tomato a fruit?",
  "example.tomato.text":
    "Alex insists a tomato is a vegetable because that's how everyone cooks and eats it. I say it's a fruit, because botanically it grows from the flower and carries the seeds.",
  "example.whiteLie.label": "🤥 Are white lies OK?",
  "example.whiteLie.text":
    "Jordan told a friend they loved her new haircut when they actually hated it, and says a white lie like that is just kindness. I think real friends should hear the truth, said gently.",
  "example.knuckles.label": "🦴 Does knuckle cracking cause arthritis?",
  "example.knuckles.text":
    "My mom says cracking my knuckles will give me arthritis. I crack them all the time and I say that's a myth with no evidence behind it.",
  "example.pineapple.label": "🍍 Pineapple on pizza?",
  "example.pineapple.text":
    "Riley says pineapple on pizza is a crime against Italian cooking. I say pizza is whatever tastes good, and tradition alone is not an argument.",
  "turnstile.label": "Quick check that you're human",
  "turnstile.error": "The human check couldn't load. Refresh the page and try again.",
  "how.title": "How it works",
  "how.step1.title": "Give both sides their best shot",
  "how.step1.body": "Each side gets put in its strongest form, even the one you think is wrong.",
  "how.step2.title": "Sort the claims",
  "how.step2.body":
    "Every claim gets tagged as fact, value, definition or logic, since each kind is settled its own way.",
  "how.step3.title": "Find the crux",
  "how.step3.body":
    "It digs under each side down to bedrock and finds the one thing the whole fight hinges on.",
  "how.step4.title": "Three independent judges",
  "how.step4.body":
    "Three judges rule separately, and a close call brings in more. Confidence comes from how much they agree, not how sure they sound.",
  "how.step5.title": "Verdict, then an objection",
  "how.step5.body":
    "You get the ruling and a confidence score, plus the other side's best point. Then a separate judge plays the other side's lawyer and raises their strongest objection to a winning ruling on facts or logic. If it lands, you get a warning with the reason.",
  "sample.title": "What a verdict looks like",
  "sample.badge": "Example",
  "sample.nameA": "Sam",
  "sample.nameB": "You",
  "sample.label": "You're right",
  "sample.headline": "Nobody orders a sandwich hoping for a hot dog",
  "sample.crux":
    "On shape alone a hot dog could pass as a sandwich, but that's not how anyone actually uses the word.",
  "sample.why":
    "Sam's case rests on shape alone. A word means what people use it for, and a sandwich order at any deli never comes back as a hot dog.",
  "sample.bestPoint":
    "A split roll with a filling inside does fit most dictionary definitions of a sandwich.",
  "faq.title": "Things people ask",
  "faq.fair.q": "Is it fair?",
  "faq.fair.a":
    "It tries hard to be. Names become Party A and Party B, so the judges never know who's who. Both sides get argued at their strongest, and three judges rule separately. If they disagree, the confidence score drops and tells you. On a close call, more judges get called in first. It can still be wrong, so check the facts it lists.",
  "faq.private.q": "Is my text private?",
  "faq.private.a":
    "You need an account to get a verdict. Your text goes to an outside AI service so the names can be swapped for Party A and Party B, and only that version is judged. We keep what you wrote, names included, encrypted, so you can see it again; you can have it removed any time. Share links show the names you choose, or none.",
  "faq.powers.q": "What powers it?",
  "faq.powers.a":
    "An AI model from an outside provider. Three judges run side by side on a structured judging prompt, with more joining on a close call. Winning rulings on facts or logic then face an objection from a separate judge playing the other side's lawyer. The confidence math is plain code that counts how often the judges agree.",
  "faq.taste.q": "What if it's just a matter of taste?",
  "faq.taste.a":
    "Then it'll tell you: “It depends on your values” or “Same word, different meanings”. You still see which way the judges lean, clearly marked as a forced ruling.",
  "faq.legal.q": "Is this legal advice?",
  "faq.legal.a":
    "No. Judge is for fun and for thinking a bit more clearly about everyday spats. For anything legal, medical or financial, talk to a qualified human.",
  "footer.about": "About",
  "footer.privacy": "Privacy",
  "footer.home": "Settle an argument",
  "footer.note": "For fun and clarity, not legal advice.",
  "footer.language": "Language",
  "footer.nav": "Site links",
  "notFound.title": "This verdict has left the courtroom",
  "about.title": "About Judge",
  "about.kicker": "How we judge",
  "about.lead":
    "Judge is a small, opinionated referee for everyday arguments. Tell it what you're fighting about and it'll say who's right. Or, just as handy, why nobody is.",
  "about.honestTitle": "Honest labels",
  "about.honest":
    "Not every fight has a winner. A verdict can be a clear win, a split decision, “it depends on your values”, or “same word, different meanings”. If you still want a winner, you get a forced ruling, labeled as one.",
  "about.limitsTitle": "Limits",
  "about.limit1":
    "It only knows what you tell it, and how you tell the story shapes the result. Include the other side the way they'd put it.",
  "about.limit2":
    "AI judges can get facts wrong. Every verdict lists the facts it leans on so you can check them.",
  "about.limit3":
    "Swapping out names works most of the time, but unusual names or nicknames can slip through.",
  "about.limit4": "It's for fun and clarity, not legal, medical or financial advice.",
  "about.builtTitle": "Under the hood",
  "about.built":
    "Judge runs on an AI model from an outside provider. Three judges work in parallel and more join on a close call. How much they agree sets the confidence score, and a winning ruling on facts or logic faces an objection from a separate judge before it stands.",
  "about.art": "Pixel art: {pack} by {author}",
  "privacy.title": "Privacy",
  "privacy.kicker": "Your data",
  "privacy.lead":
    "Short version: we keep what you write, names included, encrypted, so you can come back to it. The judges only ever read a version with the names taken out. You can have it removed any time. We don't sell your data. If Judge is ever sold or merged, it passes to the new owner under this policy.",
  "privacy.whoTitle": "Who we are",
  "privacy.who":
    "Judge is run by Alazy Inc., a corporation in Ontario, Canada.\nRegistered office: {address}.\nWe decide what is collected and why. The person in charge of personal information is Aytu Tuna, director. Contact: {email}.",
  "privacy.storedTitle": "What we store",
  "privacy.stored":
    "For every verdict we keep your text exactly as you wrote it (with your answers to the judges' questions and the text read from any screenshots), and a list of which name became which label. These are encrypted with a key that isn't stored in the database. We also keep the anonymized version the judges read (names swapped for Party A and Party B), the settings you picked, the verdict, any translation, and the names you choose to show on the share page.\nWe also count how Judge is used: which screens and features, with the app version, device model, system version, language and the country of your connection, and in the apps a device identifier. When you're signed in, this is tied to your account. Usage events are kept for 90 days, and links between your account and your devices until 180 days after they were last used. The apps and the website have a Usage statistics switch in Settings, and the website also sends nothing when your browser sends Do Not Track or Global Privacy Control. Usage events never include any case text. We keep none for an account under 18, and we delete the ones we had.\nIf you rate a verdict, we keep the rating with it. A rating can be cleared; we keep the row without the up or down. We also keep a record of your private details agreement and of your Help improve Judge choices, with the date, the language and platform, and the wording you saw.\nFor your age we keep that you gave your date of birth, when, and how you confirmed it (your date of birth, your phone's age signal or, in older app versions, a tick saying you are 18 or older). We keep the date of birth itself only while you are under 18. If you are under 18, we also keep the countries we used to apply local age rules (the country of your connection, of your app store and the one you said you live in) and whether Quebec applies, until you delete your account. If a parent has to agree, we keep a record of the request and the answer, described under Age.\nTo hold a free verdict to one a day for each browser or device, we keep a random browser or device ID next to your account ID.\nIf you use Friends, Report, Block or notifications, we keep what the sections on those say.",
  "privacy.friendsTitle": "Friends",
  "privacy.friends":
    "Friends is optional. You join by choosing a username, and nothing else in Judge needs one. You need an account with a date of birth on file. An account that is closed, blocked for age or waiting for a parent can't use it.\nWhat others see. Your username, and a display name if you add one (1 to 30 characters). Everyone who finds you sees both, teens included. We never show your email, real name, profile picture, age, country, verdicts, cases or who your friends are. Don't put an email address, phone number or link in a display name. We check usernames and display names for offensive words, mainly in English and some other languages. That is not perfect, so use Report for a name we missed.\nFinding people. Only by exact username, or with a friend code. There is no list to browse and no search by the start of a name. A friend code is a short code or a link you make. It doesn't expire, anyone who has it can send you a request, and making a new one ends the old one. Every request needs the other person to approve it, for adults and teens alike. If you decline, we don't tell the sender. If you block someone, we don't tell them either.\nSending a case. A friend can send you a case. Opening it gives you the case's invite link, and you still choose \"Answer as\" yourself. Unfriending does not take back a link someone already opened. Block closes the blocked person's unanswered side on your cases. People who are not your friends can't send you a case through Friends. Anyone who has a case's invite link can still open it, as before.\nLimits. 300 friends. 20 requests waiting at once, and 5 requests an hour and 20 a day. 10 cases sent to friends an hour and 30 a day. A request expires after 30 days. You can change your username once every 14 days, and an old username is held for 30 days so nobody can take it.\nWhat we keep. Your username, display name, a random key used only for reports about you, and the dates. Your friends list. Requests until they are decided or expire. Your friend code, as a scrambled form only; we can't show it again. Cases sent to a friend, until 30 days after the case ends. When you leave Friends or delete your account, all of this is deleted, and the username is held for 30 days. Your data download includes your Friends data, except your code.\nFriend requests and cases from friends also reach you as notifications and email; see Notifications and email.",
  "privacy.reportsTitle": "Report and Block",
  "privacy.reports":
    "You can report a verdict, another side's text in a case, or a person in Friends. You pick a reason (harassment, hate, sexual content, private images shared without consent, self-harm, violence or threats, spam, an offensive name, or something else) and can add a note of up to 1000 characters. You can send up to 20 reports a day, and one for each thing.\nWhat we keep. Your account ID, what you reported (a reference, not a copy), the reason, your note, the time, and whether it is open or settled. We also email the report to {email} with the reason, your note, your account ID and the reported content as we store it: for a verdict, the anonymized text and the verdict; for a side, that side's text and its screenshot transcripts; for a person, the username, display name and profile dates.\nWhat we do. A person reads every report. We may remove what you reported, close an account that breaks the terms, or do nothing. We don't tell the person you reported who you are. If you report private images shared without consent, we read it first and take the images down, and any copy of the same content, no later than 48 hours after your report. If you report self-harm, the screen points to a helpline.\nWhen you delete your account, reports you made that are settled are deleted. Open ones lose the link to your account, and the note once it has been emailed. A report about you stays but loses the link to your account.\nBlock. You can block a person from a case, from a verdict or from Friends. They can't send you invites or friend requests, you stop being friends, and requests and cases between you are removed. We don't tell them. We keep the two account IDs, where you made the block, a label (the username at that time for a Friends block, the party letter for a case), and the time. You can unblock in Settings; that does not bring back old requests or invites. A block is deleted when either account is deleted.",
  "privacy.pushTitle": "Notifications and email",
  "privacy.push":
    "Notifications. The apps can send push notifications once you allow them. They go through Apple Push Notification service on iPhone and Google Firebase Cloud Messaging on Android. For each device we keep the push token, the platform, the app version, your app's language, a device ID, the session it came from, when it last worked and how many times it failed. We keep up to 10 devices for an account. A token is deleted when you sign out, when you delete your account, when Apple or Google say it no longer works, and after 90 days without use. Apple or Google receive the token, the notice and the time. On Android, Firebase also creates an installation ID on your phone. Google uses it; we don't keep it.\nA notification is a fixed sentence and never contains case text, names, usernames or a verdict. It says only that something happened: the other side wrote theirs, a verdict is ready, a verdict couldn't finish, you have a friend request or a case from a friend, or a request was accepted. Teens get the same notifications as adults. We send no reminders and no \"come back\" messages. The app icon can show a count of what you haven't seen.\nDelivery records (an ID, the kind of notice and the result, no text) are kept for 7 days.\nEmail. For the same events we can send an email, through Resend. Friend emails show the sender as \"Name (@username)\"; subjects stay generic. Every friend email has an unsubscribe link that turns off those friend emails with one click. We also email you when someone answers your case (no case text), when you change your password, and for sign-in codes. A parent's email is described under Age.\nSettings. In Settings, Notifications, you can turn each event on or off for push and for email, and the icon count on or off. Your choices are deleted with your account. A notification that is switched off is not sent.",
  "privacy.helpTitle": "Help improve Judge",
  "privacy.help":
    "Off unless you turn it on. When it is on, we may use the anonymized text the judges read, their verdicts and your ratings to test and train AI models: Judge's own and, if Judge is ever sold or merged, the new owner's. Names are never part of it. Turning it off keeps everything you made out of any training from then on. We record when you turned it on or off.\n\"Anonymized\" here means names are taken out; other details you wrote may still be in the text. It covers only verdicts made while it is on, and a case only when everyone who wrote a side has it on. Models already trained are not changed. Nothing has been trained yet. Judge works the same with it off. People under 18 can't turn it on and are never asked. If we learn you are under 18, it is turned off and your earlier verdicts are taken out of it.\nWe ask after your second finished verdict, on your own verdict page right after judging, until you answer. We never ask on a verdict someone else shared with you. The card says: \"Let Judge use your anonymized verdicts and ratings to train AI. Names are never included.\" You can change your answer in Settings at any time.",
  "privacy.purposesTitle": "Why we use your data",
  "privacy.purposes":
    "- To give you a verdict, run your account, and handle purchases and support. Basis (EU, UK and Brazil): needed to provide the service you asked for.\n- To keep Judge secure and working: rate limits, the human check, spotting people who farm free credits (including one free verdict a day for each browser or device), error reports, usage counts, and keeping a scrambled form of an email after deletion. Basis: our legitimate interest in a safe, working service. You can object by email. The apps and the website have a Usage statistics switch, and your browser's Do Not Track or Global Privacy Control stops the website's own usage events. We keep no usage counts for anyone under 18.\n- To check your age with the date of birth you give us and, if you allow it, your phone's age signal. We use it to keep people under 13 out and to give people under 18 safer settings. Basis: our legitimate interest in keeping people under 13 out and protecting teens, or a legal duty where an app-store age law applies.\n- To apply local age rules: a parent's agreement where the law asks for it, and 18 and older in Brazil. For this we use the country of your connection and, for a teen of 13 to 15, the country they say they live in. Basis: legal obligation where the law requires it, otherwise our legitimate interest in following the age rules where you live.\n- To ask a parent or guardian to agree, and to keep proof of their answer. Basis: legal obligation where the law requires it, otherwise our legitimate interest in being able to show that a parent agreed.\n- To run Friends: usernames, requests, friend codes and cases sent to friends. Basis: the service you asked for when you join Friends.\n- To send notifications and emails you asked for, and to let you switch them off. Basis: the service you asked for, and your choice in the apps.\n- To handle reports and blocks, remove content that breaks the terms, and protect people, children above all. Basis: our legitimate interest in a safe service, and legal obligation where the law requires it, such as UK online safety law.\n- To take payments and keep your credits and plan. Basis: the contract.\n- To handle private details you choose to put in a case (health, relationships, religion and similar). Basis: your explicit consent through the private details box; for the rest of your case, the contract to give you a verdict.\n- To keep the text with names taken out for 30 days after you remove something, in case of abuse or a legal claim. Basis: our legitimate interest.\n- To keep proof of what you agreed to: the private details agreement and your Help improve Judge choices. Basis: our legitimate interest in being able to show what you agreed to.\n- To use your anonymized verdicts and ratings for AI training. Basis: your consent, only if you turn it on.\n- To follow the law and keep records we must keep. Basis: legal obligation.\nWe never use your data for ads and we have no ad trackers. If we ever want a new use, we tell you first and ask again if the law needs your consent.",
  "privacy.sensitiveTitle": "What to leave out",
  "privacy.sensitive":
    "Disputes can touch private subjects such as health, relationships, religion or money. Write only what the verdict needs, and leave out private details about other people. Judge is not for emergencies or legal advice.\nBefore your first verdict, your first side of a case, or your first answer to a case, we ask you to tick a box: \"My text may include private details, like health or relationships. Judge sends it, with names taken out, to an outside AI service provider to write my verdict, and keeps it until I remove it.\" You can continue only when it is ticked. We ask it once per account; if you already have an account, we ask on your next verdict. Everyone who answers a case needs an account, so they see the same box. We keep a record of the tick with the date, the language, the platform and the wording you saw.",
  "privacy.othersTitle": "People you write about",
  "privacy.others":
    "Your text may describe someone who does not use Judge. The judges see them only under labels such as \"Person C\". We keep their names encrypted, with a coded fingerprint of each name (a keyed hash, not the name). Names can appear on a share page as described under Who can see what. If you are named in someone else's case, email {email} with the link and we will remove your name from the share page or look at your objection.",
  "privacy.automatedTitle": "Verdicts come from AI",
  "privacy.automated":
    "AI models write your verdict, with no person reading it first. It is an opinion on the argument as it was written, from the text with names taken out, any web sources shown, and your answers. It is not legal advice and is not binding. No decision about you, your account, a price or your access is made from it. It can be wrong or one-sided. If you disagree, rate it \"Not fair\", add context, or email {email} and a person will look at it. Everyone on a case can ask too.",
  "privacy.accessTitle": "Who can see what",
  "privacy.access":
    "You: your original text and names, on any device when you're signed in, or on the device you used through a private code saved in your browser or the app (we only keep a scrambled form of that code). Verdicts and answers written signed out, before an account was needed, stay listed in that browser with their headlines and your names as you wrote them, so the Verdicts page can show them: anyone using the same browser sees that list. On a shared computer, sign in or use a private window; signing out or clearing the site's data removes the list.\nIn a case with several sides each person sees only their own original; after the verdict everyone on the case sees every anonymized account, as the judges read them.\nThe judges (AI models run by our AI provider): only the anonymized version.\nAnyone with the share link: the verdict with display names. By default that's the name you choose for yourself and the first names of the others as you wrote them. On your own verdict you can change them or switch names off at any time, and then the page shows Party A and Party B. If you are under 18, your share pages always show Party A and Party B, and names can't be switched on. On a case, the person who started it decides, and while anyone on the case is under 18 names stay off and nobody can switch them on.\nPeople you meet in Friends: what Friends shows, described under Friends.\nUs: we can decrypt originals with the key, and look at stored text only to handle a support request from you, investigate abuse, handle a report, or when the law requires it.",
  "privacy.casesTitle": "Cases and appeals",
  "privacy.cases":
    "In a case, each side is anonymized when it's sent, the same way as a verdict. The anonymized text is what the judges read; each person's side as they wrote it, with its list of names, is stored encrypted, and only that person can see it. Each person types the name they want shown on the share page when they send their side; left empty, it's Party A, Party B and so on. A case has up to four sides.\nYou send one invite link, or send the case to a friend, who then gets the same link. Each person who opens it signs in, taps \"Answer as\" and takes the next free side. An answered side is tied to that person's account for good, so only they can add context later or see their original. A side someone opened but did not answer can be taken by another person after 30 minutes without activity, once no other side is free. Answers are rate-limited with a keyed hash of the person's IP address. The invite link is not kept as it is: we keep a hash of it and a random part, and can rebuild the link only with a secret key, so the person who started the case can copy it again. Answers given before an account was needed stay in that browser's list, and signing in there adds them to that person's account. To give the same person the same label in both accounts, the server keeps coded fingerprints of names inside each case (keyed hashes, not the names themselves).\nUntil the verdict, no side can read another side's text; after the verdict, everyone on the case can read every anonymized account. If anyone on a case is under 18, the share page always shows Party A, Party B and so on, and nobody can switch names on. Context added after a verdict (an appeal) is handled the same way. When someone answers, we may email or notify you with a short note without any case text.\nAny side can remove its own side: the original and display name are erased, and the case's share links stop working for everyone. Deleting your account does this for every case you started or answered. A case nobody answers expires after 7 days, but your side's text stays until you remove it.",
  "privacy.webSearchTitle": "Web search and questions",
  "privacy.webSearch":
    "Every verdict sends the anonymized argument to our AI provider with web search turned on. The model writes the search queries from that anonymized text, and the results come from the provider's search partner. The sources it used are shown on the verdict. The judges may first ask you up to two questions: to come up with them, your text as you typed it, names included, goes to the AI provider once more. Your answers are anonymized together with the argument before judging; the questions and your answers as you wrote them are kept with your encrypted original.",
  "privacy.evidenceTitle": "Screenshots",
  "privacy.evidence":
    "Your browser shrinks large images before uploading them. Each image then goes to an outside AI service once so the visible text can be read; we never store the image. The raw transcript, which can still contain names, comes back to you inside a signed token your browser holds for up to 6 hours. When you send your side, the transcript is anonymized together with your text: the anonymized transcript is shown to the judges and stored with the case, and the raw transcript is kept encrypted with your original, where only you can see it. Phone numbers, e-mail addresses, social media handles and account numbers in it are replaced with placeholders for the judges too.",
  "privacy.accountsTitle": "Accounts",
  "privacy.accounts":
    "Judge is for people 13 and older. You need an account to get a verdict, and to answer someone else's case. If you sign in with Apple or Google, we keep the email address, name and profile picture link they share with us, plus which sign-in method you used, and Apple or Google can see that you signed in to Judge. If you sign in with an email code, that email goes out through Resend, and we briefly keep a record with your email address to check it: it stops working after 10 minutes and is deleted once used or soon after it expires. If you set a password, we keep only a scrambled (hashed) form of it with your account, never the password itself. When you change it, we email you and sign your other devices out.\nWe also keep your session records (a random token and when it expires, with no IP address or browser details, though the apps also record a device identifier when you sign in), your credits, your plan and its history, and which verdicts used a credit (only the verdict's ID). We also keep which verdicts and cases are yours, so you can find them on any device. On the website, signing out clears the names, lists, codes and remembered email the account left in the browser. In the apps, signing out and deleting your account clear what the account left on the device.\nAfter you sign in for the first time we ask for your date of birth, once. If you are 18 or older we don't keep the date, only that you gave it. If you are 13 to 17 we keep the date until you turn 18, and your account gets safer settings (see Age). On Android the app can ask Google Play for your age range, and on iPhone it can ask Apple, if you allow it. We keep only whether they say you are under 13, under 18, or 18 or older. If your date of birth and your phone's age signal disagree, we use the younger one. If you entered your date of birth wrong, email {email} and we can correct it.\nDeleting your account. On the account page, in the apps and on the website, you can delete your account. You enter your password or sign in again if you signed in more than 10 minutes ago. Your credits, plan and sign-in details are deleted. Your verdicts and your sides of cases are removed: what you wrote and the names are erased, and their share links stop working. Your Friends data, devices and notification settings, usage events and blocks are deleted too. Deleting does not cancel a plan bought in the App Store or Google Play: cancel it there first. A plan bought on the website is cancelled for you. We keep a few things after deletion, listed under What we keep after removal or deletion. If you can't sign in, the page at okjudge.com/delete-account explains how to ask us by email. We keep only a scrambled form of your email address, so a new account with it doesn't get a second free verdict, and stays closed if your account was closed because you are under 13.",
  "privacy.paymentsTitle": "Payments",
  "privacy.payments":
    "In the apps, credit packs and the monthly plan are bought through the App Store or Google Play. They handle your payment and send us the result. We never see your card. RevenueCat receives your account ID and purchase history from the store, tells us what you bought, and lets Restore purchases bring your account up to date.\nOn the website, payment goes through Stripe. Stripe handles your card and billing details, and works out sales tax or VAT from your country; we don't see your card number. We keep Stripe's customer ID for you and what you bought. Stripe is the one that sends receipts and runs the page where you manage or cancel the plan.\nOne balance covers the App Store, Google Play and the website. We keep your credits, your plan and its dates, and the history of what was added or used. When you delete your account, we delete these records; Apple, Google, RevenueCat and Stripe keep their own under their own policies. A refund takes back unused credits and ends the plan it belongs to; verdicts you already used stay used. When your plan is not renewed, access ends at the end of the period you paid for.",
  "privacy.removalTitle": "Removal",
  "privacy.removal":
    "Ask for removal on the verdict page (signed in, you can open it from the Verdicts page), on the case page for a case, by deleting your account, or by email. Removal erases your original text, the name list and the display names (in a case, your side's original and your display name), and the share link and its preview image stop loading for everyone. Previews already posted in chat apps are kept by those apps and may keep showing until they refresh them.\nWe keep the anonymized text and the verdict, without names, in our records for 30 days; they can no longer be opened through the link. Thirty days after you remove something, we also erase the anonymized text and the verdict, keeping only the outcome and dates, unless the law requires us to keep them longer. For a case, the thirty days start only once everyone in it has removed it. Verdicts and cases nobody removes are kept until you remove them or delete your account.\nYour original text and names are gone from every copy, backups included, within 30 days of removal. The anonymized text and the verdict are gone from backups within 30 days after they are erased. If we ever restore a backup, we apply every removal again (for that we keep a list of what was removed and when, with no text or names). A verdict made while signed out, before an account was needed, can be removed by emailing {email} with its link.",
  "privacy.afterRemovalTitle": "What we keep after removal or deletion",
  "privacy.afterRemoval":
    "After removal, and after the thirty days, we still keep:\n- the outcome and scores, the settings picked, dates, IDs, and which sides and language it had, and the ID of the account that started a case;\n- your ratings. When you delete your account, each rating is moved to a random ID, so it no longer leads to you;\n- the record of your Help improve Judge choices and your private details agreement (dates, language, platform and the wording you saw), for 6 years after you delete your account, to prove what you agreed to. Once you delete your account, these records carry a random ID and no link to your name or email;\n- if a parent was asked to agree, the record of the request and the answer (dates, the answer, the policy version, the wording and the country), with no address and no name, for 12 months after you delete your account, to show what was asked and decided;\n- reports about content or people that were still open, without the link to your account;\n- the removal list, which holds IDs, reasons, dates and the case party, for 90 days, to re-apply removals after a backup restore;\n- a scrambled form of your email, to stop repeat abuse of free credits and to keep an under-13 block in place (see Age);\n- a device record without your account link, for up to 180 days;\n- backups, for up to 30 days.\nWhen a case is erased, the coded fingerprints and labels of its names are blanked, so they are not kept.",
  "privacy.retentionTitle": "How long we keep it",
  "privacy.retention":
    "We keep verdicts and originals until you ask for removal or delete your account. To recover from a failure, the database keeps 30 days of restore history and we keep encrypted copies of it for up to 30 days, then they're deleted. They hold the same data as the server, including the encrypted originals, so they are protected like the server itself. Anything you remove is gone from every copy within the times under Removal. Rate-limit hashes last up to 48 hours. A browser or device record used to hold a free verdict to one a day is deleted after that day. Usage events are deleted after 90 days, and device links after 180 days without use. Server logs are kept for 7 days and metrics at Grafana Labs for 14 days. Crash reports at Sentry are kept for up to 30 days. A sign-in code expires after 10 minutes, and expired codes are deleted every day. A session ends 30 days after you last used it.\nFriends: your profile until you leave Friends or delete your account; a friendship until either of you ends it or deletes an account; a request until it is decided or 30 days; a case sent to a friend until 30 days after the case ends; a username hold 30 days. Push tokens are deleted after 90 days without use, and delivery records after 7 days. A report is kept until we settle it and, if you delete your account, as described under What we keep after removal or deletion.\nIf you are under 18, your date of birth is deleted within a day after you turn 18 (backups keep it up to 30 days longer). If an account under 13 is closed, its data is deleted after 7 days. A parent's link works for 14 days. An account is deleted 30 days after it started waiting for a parent, or 30 days after the parent said no or took their yes back. The parent's address is kept encrypted only while a request is open; after the answer a scrambled form stays with the record until the account is deleted. The removal list is kept for 90 days. Records of your consent choices are kept for 6 years after you delete your account, then deleted. A tick given without an account is kept for 6 years after it was given, or until its case is erased. The record of a parent's answer is kept for 12 months after you delete your account.",
  "privacy.ipTitle": "Rate limiting",
  "privacy.ip":
    "To keep the court open for everyone, we cap how many verdicts each account and how many translations each visitor can ask for, and how many reports, friend requests and cases each account can send. For translations, answers to a case, checking on a verdict while it is being judged, friend lookups and sign-in attempts, we keep a keyed hash of your IP address, not the address itself, for up to 48 hours. Sign-in limits briefly hold the address itself in server memory, for about a minute, never on disk. If the human check is on, your IP address also goes to Cloudflare for that check. It's never saved with your verdict. When you give your date of birth, we also read the country of your connection, and in Canada its province, to apply local age rules. We keep the countries only if you are under 18, until you delete your account, and of the province only whether Quebec applies.",
  "privacy.processorsTitle": "Who else handles your text",
  "privacy.processors":
    "The text you type, real names included, first goes to our AI provider in the United States so the names can be taken out. Only the anonymized version is judged; your original is stored encrypted, as described above.\nCloudflare hosts Judge (see Where your data is). If the human check is on, Cloudflare Turnstile runs in your browser and checks the result with Cloudflare.\nIf you sign in, Apple or Google (whichever you pick) handle that sign-in. Resend sends our emails: sign-in codes, password changes, notes that someone answered, friend emails and the email to a parent.\nPurchases in the apps go through the App Store or Google Play and are handled by RevenueCat, which receives your account ID and purchase history. When you restore purchases, the app asks RevenueCat and we update your account to match. Purchases on the website go through Stripe.\nPush notifications go through Apple Push Notification service and, on Android, Google Firebase Cloud Messaging. They receive the push token, the fixed notice and the time, never case text.\nOur server logs stay at Cloudflare for 7 days and contain no case text. Grafana Labs receives performance metrics (counts and timings, nothing about you), stored in the EU for 14 days. Crash and error reports from the apps and this website go to Sentry, stored in the EU for up to 30 days; they include the error, the app or browser version and the device model, but no case text, account ID or connection address.\nThe Android app asks Google Play for your age range and the iPhone app asks Apple, only if you allow it, and we keep only whether they say you are under 13, under 18, or 18 or older. On Android, if Google Play says a parent has not approved a change to Judge, the app waits and shows that; this is not sent to us.\nWe are the controller; these providers handle data on our behalf.",
  "privacy.shareTitle": "Share links",
  "privacy.share":
    "Anyone with the link to a verdict can see it, with the display names you chose (or Party A and Party B if you switched names off, if the verdict is a teen's, or if anyone on the case is under 18). Links use long random IDs, and share pages ask search engines not to index them. A removed verdict's link and preview image stop loading; previews already posted in chat apps may keep showing until those apps refresh them. The share pages of an account closed for being under 13 stop loading at once. Leave out addresses, phone numbers or anything else you wouldn't want on a page others can open.",
  "privacy.locationTitle": "Where your data is",
  "privacy.location":
    "Judge runs on Cloudflare. The database (Cloudflare D1) and file storage (Cloudflare R2) are in the EU. The server code runs on Cloudflare's network and handles each request in a data center near you, so a request can be handled in another country than the EU. Cloudflare also sits in front of okjudge.com as proxy and DNS (all traffic passes through it) and runs the human check. Some processing happens in the United States: our AI provider runs the models that remove names, judge, read screenshots and search the web. Sign-in goes through Apple or Google if you pick them, emails through Resend, purchases through Apple, Google, RevenueCat or Stripe, and push notices through Apple and Google. Data handled in another country can be subject to that country's laws. We work from Canada and can see your data from there.",
  "privacy.storageTitle": "Cookies and browser storage",
  "privacy.storage":
    "The website uses a sign-in cookie (__Secure-verdict.session_token) that keeps you signed in, and short-lived ones while you sign in with Apple or Google (verdict.state lasts 5 minutes). When you use a free verdict, it also sets a cookie, verdict.browser, with a random ID that lasts two years; it only holds a free verdict to one a day for each browser, and the page scripts can't read it. Cloudflare, which runs the human check, may set its own cookies for that. None are used for tracking.\nYour browser's local storage keeps your language, theme and Gamify choice; your Usage statistics choice; an unsent draft (including the text you typed) while you sign in; a list of verdicts and cases you made signed out; private codes that let you reach your own originals; the names you used in a case; invite codes for cases you were asked to answer; the sign-in method and email you last used; the last court you picked; and which examples you have seen. Session storage holds the email address and mode while you wait for a sign-in email, and usage flags for the tab. This stays on your device. Signing out removes the names, lists, private codes, invite codes and remembered email; clearing the site's data removes the rest. The apps keep similar things on the device.",
  "privacy.notStoredTitle": "What we don't do",
  "privacy.notStored":
    "No ad trackers. We don't sell your data, and we don't share it for advertising. The website and apps do not track you across other sites. How we respond to Do Not Track: the website sends no usage events from your browser when it sends Do Not Track or Global Privacy Control, and the Usage statistics switch in the apps and on the website does the same. We keep no usage events tied to an account under 18. Our server still records a few events tied to your account (sign-in, cases and verdicts made or failed, purchases) and which device you signed in from; for an account under 18, only the device you signed in from. We never use your text to train anything unless you turned Help improve Judge on. We never put case text in a notification.",
  "privacy.securityTitle": "Keeping it safe",
  "privacy.security":
    "Originals, name lists, display names, a parent's address while a request is open, and Apple sign-in tokens are encrypted. Friend codes and invite links are kept only as scrambled forms. Traffic uses HTTPS. The encryption key is held by the server, not stored in the database, so it does not protect against someone who takes over the server. If something goes wrong with your personal information, we tell the people affected and the authorities where the law requires it.",
  "privacy.childrenTitle": "Age",
  "privacy.children":
    "Judge is for people 13 and older. After you sign in for the first time we ask for your date of birth, once. The apps may also use your phone's age signal, if you allow it. If your date of birth and your phone's age signal disagree, we use the younger one. If you entered your date of birth wrong, email {email} and we can correct it.\nIf you are under 13, we close the account at once and take its share pages down. After 7 days we delete its data, so a parent has that time to ask us for a copy. As with any deletion, we keep the few records listed under What we keep after removal or deletion, plus a scrambled form of your email so the block stays if you sign in with it again. If you think someone under 13 has an account, email {email} and we close it and delete its data.\nIf you are 13 to 17, Judge has safer settings for you. Help improve Judge is off and you can't turn it on. We keep no usage events tied to your account, only a record of the device you signed in from, which stops repeat abuse of free credits. Your share pages always show Party A and Party B instead of names, and so does any case with someone under 18. The outside AI service that writes your verdict gets an extra instruction for people your age. If you use Friends, every request to you needs your approval, and people who are not your friends can't send you a case through Friends. We never send teens reminders or \"come back\" notices. We keep your date of birth until you turn 18.\nWhere you live can change this. In Quebec, a 13-year-old needs a parent to agree. In the EU and the EEA, a teen below their country's age of digital consent (14, 15 or 16, depending on the country) needs a parent to agree. When a parent has to agree, we ask for their email address and send them a link to approve or decline. Until they approve, the account can only wait, download its data, sign out or be deleted. The link works for 14 days. An account is deleted 30 days after it started waiting, or 30 days after the parent said no. A parent can take their yes back at any time with the link in the confirmation email; the account is then locked and deleted after 30 days, unless a parent approves a new request. We keep the parent's address, encrypted, only while we wait for an answer. After that a scrambled form stays with the record until the account is deleted.\nIn Brazil, Judge is for people 18 and older. If you are under 18 and a check places you in Brazil, the account stays closed until your 18th birthday. If we got it wrong, email {email}.\nTo place you, we use the country of your connection and, if you are 13 to 15, the country you tell us you live in. If either points to a place with a rule, the rule applies. These checks are not perfect.",
  "privacy.rightsTitle": "Your rights",
  "privacy.rights":
    "Wherever you live you can ask us to show you what we hold, correct it, remove it or delete your account, stop using it for training, and give you a copy. You can do most of it yourself: remove a verdict or case on its page, delete your account on the account page, change your password, change the names shown on a verdict's or case's page, change your Friends profile or leave Friends, download your data, and switch Help improve Judge, Usage statistics and your notifications in Settings. For anything else, email {email} with the link to the verdict or case. We may ask you to write from your account's email or confirm while signed in. We answer within 30 days, or one month if that is shorter. It's free. You won't be treated worse for using your rights. Someone who asks for you needs your written permission.\nA copy of your data is a JSON file. Choose Download my data on the account page, in the apps or on the website. It holds your account and sign-in methods, how and when you confirmed your age (and your date of birth, if you are under 18), your verdicts and your sides of cases with your own text and names, the results, your ratings, your consent history, your devices, your Friends data (not your friend code), your blocks, the reports you made (without the reported content), your notification settings and devices (not the push tokens), usage events and purchases. If you are under 18, it also holds the countries we used for local age rules and whether Quebec applies; if a parent was asked to agree, it also holds the record of the request and the answer, without the parent's address. It does not hold sign-in tokens, your password or the scrambled email, and nobody else's text or names.\nIf a parent asks within 7 days after we closed an account under 13, we send them the same copy.\nYou don't have to give us data, but without your text, an account and your date of birth we can't give you a verdict.",
  "privacy.regionEuTitle": "If you are in the EU or UK",
  "privacy.regionEu":
    "- Controller: see Who we are.\n- Legal bases: see Why we use your data. For the private details you put in a case we rely on your explicit consent, given in the box before your first verdict.\n- You can also ask us to restrict our use, object to use based on our legitimate interests, take back consent at any time (without affecting what we did before), and complain to your data protection authority (in the UK, the ICO).\n- If you are 13 or older but below your country's age of digital consent (14, 15 or 16 in the EU and the EEA), a parent has to agree before your account works. See Age. In the UK the age is 13.\n- UK online safety: Judge is open to people 13 and older, so UK teens get the safer settings under Age. Every verdict, every side of a case and every person in Friends can be reported, and any person can be blocked. Reports of private images shared without consent are read first and the images come down within 48 hours. The terms say how we protect children and how we apply bans.\n- Your data is handled in the EU, Canada and the United States, as described under Where your data is. Email {email} if you want to know more about how it is transferred.\n- Automated decisions: see Verdicts come from AI.",
  "privacy.regionUsTitle": "If you are in California or another US state",
  "privacy.regionUs":
    "- In the last 12 months we collected: identifiers (email, name, account and device IDs, push tokens, usernames); your dispute text and answers; ratings and consent choices; purchase history; usage and device data (country, device model, app version); how and when you confirmed your age, your date of birth if you are under 18, and your phone's age signal if you allow it; your Friends connections and reports; and sensitive information (account sign-in, and any health or similar details in your text). Sources: you, your phone's sign-in and store, and our own apps. Purposes: see Why we use your data. Recipients: the categories under Who else handles your text.\n- We do not sell or share personal information for advertising, and have not in the past 12 months. We do not profile you. We use sensitive information only to give you the service, so there is nothing to limit or opt out of.\n- Rights: know, access, correct, delete, and a portable copy. You can use an authorized agent. We answer within 30 days, or one month if that is shorter. To appeal a refusal, email {email} with \"Appeal\". We decide an appeal within 45 days. If we deny it, you can contact your state Attorney General.\n- Retention: see How long we keep it and What we keep after removal or deletion.\n- Do Not Track: see What we don't do. No ad or tracking companies collect data on our pages. Cloudflare runs the human check and sees your connection for that purpose.\n- We do not sell personal information, or share it for cross-context advertising, for anyone, including people under 16. We close accounts of people we learn are under 13 and delete their data after 7 days. Other states' rights are the same list.",
  "privacy.regionCaTitle": "If you are in Canada or Quebec",
  "privacy.regionCa":
    "Judge is run from Canada and handles personal information under PIPEDA: we collect only what the service needs, use it only for that, protect it, and you can ask to see, correct or remove what we hold about you. We answer within 30 days. You can complain to the Office of the Privacy Commissioner of Canada (priv.gc.ca). If you are in Quebec:\n- The person in charge of personal information is Aytu Tuna, director of Alazy Inc., at {email}.\n- A person under 14 needs a parent or guardian to agree. A 13-year-old who says they live in Quebec, or whose connection is in Quebec, gets the parent step described under Age.\n- Some data is sent outside Quebec: to our database and storage in the EU, to the AI provider and other vendors in the United States, and to Canada outside Quebec.\n- Judge records only the country of your connection, for usage counts, and does not track your precise location. For a teen it also keeps the country and whether you said you live in Quebec, to apply age rules. The verdict judges the argument you describe and is not used to build a profile of you. Usage counts are tied to your account as described under What we store.\n- Friends is off until you choose a username. Help improve Judge is off until you turn it on, and you can turn either off at any time.\n- You can also ask to withdraw consent, to get your data in a commonly used format, and you can complain to the Commission d'accès à l'information.",
  "privacy.regionBrTitle": "If you are in Brazil",
  "privacy.regionBr":
    "Judge is for people 18 and older in Brazil. Controller and contact: see Who we are. {email} is also the channel for LGPD requests. We are the controller; the providers under Who else handles your text act for us. Legal bases: see Why we use your data. You can ask us to confirm we process your data; give you access; correct it; anonymize, block or delete excessive or unlawful data; give portability; delete data we use on your consent; tell you who we shared it with; tell you about the choice to refuse consent and its effect; and withdraw consent. It's free. You can also complain to the ANPD. Your data is sent abroad as described in Where your data is.",
  "privacy.changesTitle": "Changes",
  "privacy.changes":
    "If we change this policy in a way that matters, we update the date at the top of this page. We never use data you gave us under an older policy for a new purpose without asking you first. We review it at least once a year.",
  "privacy.contactTitle": "Contact",
  "privacy.contact":
    "Questions, or a request to see, correct or remove your data? Email {email} with the link to the verdict or case.",
  "nav.signIn": "Sign in",
  "nav.account": "Account",
  "nav.pricing": "Pricing",
  "nav.accountMenu": "Account menu",
  "nav.signOut": "Sign out",
  "nav.new": "New",
  "nav.verdicts": "Verdicts",
  "nav.links": "Links",
  "nav.tabs": "Sections",
  "nav.settings": "Settings",
  "settings.appearance": "Appearance",
  "settings.darkMode": "Dark mode",
  "settings.usageStats": "Usage statistics",
  "settings.usageStatsHint":
    "Counts of which screens and features are used, tied to your account when signed in. No case text is ever sent.",
  "settings.usageStatsTeen": "Off for accounts under 18.",
  "settings.usageStatsBrowser": "Off because your browser asks sites not to track you.",
  "consent.cardTitle": "Help improve Judge?",
  "consent.cardYes": "Sure",
  "consent.cardNo": "No thanks",
  "consent.switchTitle": "Help improve Judge",
  "consent.cardBody":
    "Let Judge use your anonymized verdicts and ratings to train AI. Names are never included.",
  "consent.cardLink": "How it works",
  "consent.switchDetail":
    "Lets Judge use your anonymized verdicts and ratings to train AI. Off unless you turn it on.",
  "consent.sensitiveTitle": "Before you start",
  "consent.sensitiveBody":
    "My text may include private details, like health or relationships. Judge sends it, with names taken out, to an outside AI service provider to write my verdict, and keeps it until I remove it.",
  "consent.sensitiveContinue": "Continue",
  "account.export": "Download my data",
  "account.exportBusy": "Preparing your file…",
  "account.exportFailed":
    "We couldn't prepare your data just now. Mind trying again?",
  "deletePage.title": "Delete your Judge account",
  "deletePage.lead":
    "Judge is an app by Alazy Inc.. You can delete your account and its data yourself, any time, in the app or on the website.",
  "deletePage.appTitle": "In the app",
  "deletePage.app":
    "Open Judge, go to Account, tap Delete account and confirm.",
  "deletePage.webTitle": "On the website",
  "deletePage.web":
    "Sign in at okjudge.com, open Account, choose Delete account and confirm.",
  "deletePage.billingTitle": "If you have a plan",
  "deletePage.billing":
    "Deleting your account doesn't cancel a plan bought in the App Store or Google Play, and the store keeps charging you. Cancel it first in the App Store's or Google Play's subscription settings.",
  "deletePage.removedTitle": "What is deleted",
  "deletePage.removed":
    "Your account, sign-in records, credits, plan and usage events are deleted. Your verdicts and your sides of cases are removed: your original text and names are erased at once, and the anonymized text and verdict 30 days later (for a case, 30 days after everyone in it has removed it).",
  "deletePage.keptTitle": "What we keep",
  "deletePage.kept":
    "The outcome and dates of removed verdicts, with no text or names. Your ratings, moved to a random ID so they don't lead to you. Your consent records for 6 years, with no link to you. A device record without your account, for up to 180 days. A list of what was removed, with IDs and dates but no text, for 90 days. A scrambled form of your email, to stop repeat abuse of free credits. Backups hold older copies for up to 30 days.",
  "deletePage.mailTitle": "Ask by email",
  "deletePage.mail":
    "Can't sign in? Email {email} from the address on your account and ask us to delete it.",
  "rating.prompt": "Fair verdict?",
  "rating.fair": "Fair",
  "rating.notFair": "Not fair",
  "rating.thanks": "Thanks",
  "footer.pricing": "Pricing",
  "tier.lockedSignIn": "(locked: sign in to use it)",
  "tier.getPremium": "Get more verdicts",
  "tier.checking": "Checking if anything's missing…",
  "clarify.title": "Before the judges rule",
  "clarify.lead": "These could change who's right.",
  "clarify.answerAria": "Answer to question {n}:",
  "clarify.placeholder": "Your answer (optional)",
  "clarify.other": "Other",
  "clarify.skip": "Skip and judge",
  "clarify.submit": "Get the verdict",
  "clarify.back": "Edit the argument",
  "thinking.factcheck": "Checking the facts on the web…",
  "thinking.factcheckDone": "Web check finished.",
  "factcheck.title": "Checked on the web",
  "factcheck.lead": "The judges saw these search results before ruling.",
  "factcheck.status.supported": "Holds up",
  "factcheck.status.refuted": "Doesn't hold up",
  "factcheck.status.mixed": "Partly true",
  "factcheck.status.unverified": "Couldn't confirm",
  "factcheck.sources": "Sources",
  "factcheck.sourceAria": "{title}, opens in a new tab",
  "factcheck.none": "Nothing to check on the web.",
  "factcheck.noneFactual": "Nothing to check on the web.",
  "factcheck.unavailable": "The web check didn't finish this time, so the judges ruled without it.",
  "signin.title": "Sign in",
  "signin.lead": "Your first verdict is free.",
  "signin.apple": "Continue with Apple",
  "signin.google": "Continue with Google",
  "signin.emailToggle": "Use email instead",
  "signin.emailLabel": "Email address",
  "signin.emailPlaceholder": "you@example.com",
  "signin.emailSubmit": "Email me a sign-in link",
  "signin.emailSent": "Check your inbox. We sent a sign-in link to {email}. It works for 10 minutes.",
  "signin.emailInvalid": "That email address doesn't look right.",
  "signin.codeRequest": "Email me a code",
  "signin.codeSent": "We emailed a code to {email}. It works for 10 minutes.",
  "signin.codeLabel": "Enter the 6-digit code",
  "signin.codeSubmit": "Sign in",
  "signin.codeInvalid": "That code isn't right. Check the email and try again.",
  "signin.codeExpired": "That code has expired. Ask for a new one.",
  "signin.codeTooMany": "Too many wrong tries for this code. Ask for a new one.",
  "signin.codeResend": "Send a new code",
  "signin.changeEmail": "Use a different email",
  "signin.password": "Password",
  "signin.passwordNew": "New password",
  "signin.passwordShow": "Show password",
  "signin.create": "Create an account",
  "signin.forgot": "Forgot password?",
  "signin.useCode": "Email me a code instead",
  "signin.usePassword": "Use a password instead",
  "signin.passwordWrong": "That email and password don't match.",
  "signin.passwordShort": "Use at least 8 characters.",
  "signin.createNote": "We'll email you a code to confirm.",
  "signin.passwordChoose": "You're signed in. Choose a password for next time.",
  "signin.passwordSave": "Save password",
  "signin.passwordSaveFailed": "We couldn't save the password. Try again.",
  "signin.passwordSubmit": "Sign in",
  "signin.rateLimited": "Too many tries. Wait a minute and try again.",
  "signin.serviceDown": "Sign-in isn't available right now. Try again later.",
  "signin.offline": "You seem to be offline. Check your connection and try again.",
  "signin.dev": "Continue as test user",
  "signin.devNote": "Local testing only. This button never shows on the live site.",
  "signin.unavailable": "Sign-in isn't set up on this site yet.",
  "signin.providerUnavailable": "Not available yet",
  "signin.failed": "We couldn't sign you in. Mind trying again?",
  "signin.legal": "By continuing, you agree to the {terms} and the {privacy}. An outside AI reads your arguments.",
  "signin.legalLink": "Privacy Policy",
  "signin.loading": "Loading sign-in options…",
  "signin.or": "or",
  "signin.continue": "Continue",
  "signin.lastUsed": "Last used",
  "signin.codeResendIn": "Resend in {n}s",
  "signin.skip": "Skip",
  "account.title": "Your account",
  "account.signedInAs": "Signed in as {email}",
  "account.plan": "Your plan",
  "account.credits": "Credits left",
  "account.subscription": "Monthly plan",
  "account.subscriptionNone": "Not active",
  "account.subscriptionUntil": "Active until {date}",
  "account.subscriptionRenews": "Renews on {date}",
  "account.fairUse": "{used} of {cap} verdicts used this month",
  "account.getPremium": "Get more verdicts",
  "account.signOut": "Sign out",
  "account.delete": "Delete account",
  "account.deleteConfirm":
    "Your credits, plan and sign-in details are deleted. Your verdicts and your sides of cases are removed: what you wrote and the names are erased, and their share links stop working.",
  "account.deleteTitle": "Delete your account?",
  "settings.passwordChange": "Change password",
  "settings.passwordCurrent": "Current password",
  "settings.passwordChanged": "Password changed. Your other devices are signed out.",
  "settings.deleteBillingApple":
    "Your plan is billed by the App Store. Deleting your account doesn't cancel it, so cancel it there first.",
  "settings.deleteBillingGoogle":
    "Your plan is billed by Google Play. Deleting your account doesn't cancel it, so cancel it there first.",
  "settings.manageSubscription": "Manage subscription",
  "settings.deletePassword": "Your password",
  "account.deleteYes": "Yes, delete it",
  "account.deleteCancel": "Keep my account",
  "account.deleted": "Account deleted.",
  "account.deleteLimited": "Too many tries. Try again later.",
  "account.deleteFailed": "We couldn't delete the account just now. Mind trying again?",
  "account.loadFailed": "We couldn't load your account. Try again in a moment.",
  "account.loading": "Loading your account…",
  "pricing.title": "Your first verdict is on us.",
  "pricing.titleMember": "Get more verdicts.",
  "pricing.included.title": "Every verdict",
  "pricing.buy.title": "Packs and the monthly plan",
  "pricing.premium.f1": "Facts checked on the web, with the sources on your verdict",
  "pricing.premium.f2": "Three AI judges and an honest confidence score, with more called in when it's close",
  "pricing.premium.f3": "Up to two quick questions when a key fact is missing",
  "pricing.premium.f4": "Names swapped out before judging",
  "pricing.packsTitle": "Credit packs",
  "pricing.packsLead": "Each verdict uses one credit.",
  "pricing.pack": "{n} verdicts",
  "pricing.pack.one": "1 verdict",
  "pricing.perVerdict": "{price} per verdict",
  "pricing.monthly.title": "Monthly plan",
  "pricing.monthly.renews": "Renews every month",
  "pricing.monthly.cap": "{n} verdicts a month",
  "pricing.comingSoon": "Coming soon",
  "pricing.note": "Prices are in US dollars. Payments aren't open yet, so nothing can be bought today.",
  "pricing.signIn": "Create an account for your free verdict",
  "pricing.preview": "Verdicts aren't switched on here yet. This page is a preview.",
  "error.signin_required": "Sign in to continue.",
  "error.premium_required": "Verdicts need credits or the monthly plan.",
  "error.no_credits": "You're out of verdicts. Pick a pack or go monthly on the Pricing page.",
  "error.fair_use": "You've used this month's verdicts. More on {date}.",
  "error.fair_useSoon": "You've used this month's verdicts. More soon.",
  "error.in_progress": "That verdict is still being worked on. Give it a moment.",
  "error.bad_origin": "That request came from somewhere we don't recognize. Reload the page and try again.",
  "error.not_found": "We couldn't find that.",
  "error.case_closed": "This case isn't taking that anymore.",
  "error.seat_moved": "Your place was freed. Open the link again.",
  "cantJudge.notArgument.headline": "There's nothing here to judge",
  "cantJudge.notArgument.body": "Tell us what the disagreement is, and what each side says. No verdict was used.",
  "cantJudge.refused.headline": "The judges can't weigh in on this one",
  "cantJudge.refused.body": "Try putting it another way. No verdict was used.",
  "cantJudge.support.headline": "This sounds bigger than a verdict",
  "cantJudge.support.body": "If you or someone else is in danger, or you're thinking about hurting yourself, please talk to someone you trust or a local helpline. No verdict was used.",
  "cantJudge.support.action": "Find help near you",
  "error.case_expired": "This invite has expired.",
  "error.appeal_used": "You've already added context to this case.",
  "error.appeal_limit": "You've added context to this verdict twice. That's as many times as one verdict takes.",
  "error.not_party": "Only the people in this case can do that.",
  "error.own_case": "This is your own invite. Send the link to the other person.",
  "error.too_large": "That's too big. Try a smaller image.",
  "error.unsupported_media": "We can only read PNG, JPEG, WebP or GIF images.",
  "error.too_many_files": "That's more images than you can add here.",
  "error.evidence_invalid": "One of your images expired or couldn't be checked. Remove it and add it again.",
  "error.anonymize_failed": "We couldn't take the names out of your text. Try again, or write initials instead of full names.",
  // --- Two-sided cases, evidence and appeals ---
  "mode.label": "How should we judge it?",
  "mode.now": "Just me (instant)",
  "mode.both": "Both sides (send a link)",
  "mode.nowHint": "You tell it, and the judges rule right away.",
  "mode.bothHint":
    "We'll give you a private link. They tell their side; neither of you sees the other's until the verdict.",
  "mode.signIn": "Sign in to send a link",
  "case.create": "Create the invite",
  "case.creating": "Anonymizing your side…",
  "case.title": "Your case",
  "case.loading": "Loading the case…",
  "case.loadFailed": "We couldn't load this case. Try again in a moment.",
  "case.notFound": "We couldn't find this case. It may have been deleted, or it belongs to another account.",
  "case.signIn": "Sign in to see your case.",
  "case.status.awaiting": "Waiting for the other side",
  "case.status.judging": "The judges are on it",
  "case.status.judged": "Verdict",
  "case.status.failed": "The judges couldn't finish",
  "case.status.expired": "The invite expired",
  "case.invite.copied": "Link copied",
  "case.invite.share": "Share link",
  "case.invite.shareText": "I asked Judge to settle our argument. Tell your side here. I won't see it until the verdict.",
  "case.invite.reset": "Make a new link",
  "case.invite.resetConfirm": "The link you already sent will stop working. Make a new one?",
  "case.invite.resetYes": "Yes, make a new link",
  "case.invite.resetDone": "Old link turned off. Send the new one.",
  "case.judgeNow": "Judge with only my side",
  "case.judgeNow.confirm": "Get a one-sided verdict now? The invite closes and they can't answer anymore.",
  "case.judgeNow.yes": "Yes, judge it now",
  "case.judgeExpired.confirm": "Get a verdict on your side alone? This uses 1 verdict.",
  "case.judgeExpired.yes": "Yes, use 1 verdict",
  "case.side.waiting": "Waiting",
  "case.side.answered": "Answered",
  "case.side.opened": "Opened",
  "case.side.typing": "Typing…",
  "case.judgeAnswered": "Judge with the sides that answered",
  "case.judgeAnswered.confirm": "Get a verdict from the sides that have answered? The other invites close and those people can't answer anymore.",
  "case.cancel": "Cancel",
  "case.retry": "Try again",
  "case.failedBody": "Your credit is back. You can try again now.",
  "case.failedBodyFree": "Something went wrong on our side. Trying again uses 1 verdict.",
  "case.yourSide": "Your side, as the judges read it",
  "case.accounts": "What each side told the judges",
  "case.accountA": "Party A's account",
  "case.accountB": "Party B's account",
  "case.accountC": "Party C's account",
  "case.accountD": "Party D's account",
  "case.accountYou": "Your account ({label})",
  "case.contextA": "Party A added context",
  "case.contextB": "Party B added context",
  "case.contextC": "Party C added context",
  "case.contextD": "Party D added context",
  "case.contextYou": "Context you added ({label})",
  "case.evidenceItem": "Image {n}, as the judges read it",
  "case.answered": "The judges are on it.",
  "case.judgingAlone": "The judges are on it.",
  "case.expiredBody":
    "Nobody answered in 7 days, so your credit is back. You can still get a verdict on your side alone.",
  "case.expiredBodyFree": "Nobody answered in 7 days. You can still get a verdict on your side alone.",
  "case.oneSided": "Judged on your side only.",
  "case.startOver": "Start a new case",
  "case.list.untitled": "Case from {date}",
  "case.list.untitledSoon": "Case",
  "respond.title": "Tell your side",
  "respond.lang": "The verdict will be written in {lang}.",
  "respond.lang.en": "English",
  "respond.lang.tr": "Turkish",
  "respond.label": "Your side",
  "respond.placeholder": "What happened, from where you stand? Write it the way you'd tell a friend.",
  "respond.submit": "Send my side",
  "respond.answerAs": "Answer as {name}",
  "respond.switchAccount": "Not you? Switch account",
  "respond.moved": "Your place moved. Send again.",
  "case.write.title": "Your side",
  "case.write.placeholder": "What's the problem?",
  "case.write.lead": "The judges start once you've both written.",
  "case.write.leadAnswered": "They've written their side. Write yours to get the verdict.",
  "case.write.submit": "Send my side",
  "case.write.emailSubject": "They've written their side",
  "respond.sent": "Your side is in.",
  "respond.sentWaiting": "Your side is in. Waiting for the other person.",
  "respond.sentWaitingMany": "Your side is in. Waiting for the others.",
  "respond.ownInvite": "This is your own invite link. Send it to the other person.",
  "respond.expired": "This invite has expired.",
  "respond.closed": "This case isn't taking answers anymore.",
  "respond.withoutYou": "This case was settled without your side.",
  "respond.failed": "The judges couldn't finish this one. The person who invited you can try again.",
  "respond.notFound": "This invite link doesn't work. It may have been turned off, or part of it is missing.",
  "respond.loading": "Opening the invite…",
  "respond.inviteTitle": "This invite",
  "respond.startOwn": "Got an argument of your own to settle?",
  "respond.startOwnCta": "Start one",
  "respond.pendingMissing": "Open the invite link again to carry on.",
  "evidence.label": "Screenshots (optional)",
  "evidence.add": "Add screenshots",
  "evidence.addOne": "Add a screenshot",
  "evidence.hint": "Up to {n} images. We read the text, hide the names, and never keep the images.",
  "evidence.hintOne": "One image. We read the text, hide the names, and never keep the image.",
  "evidence.reading": "Reading…",
  "evidence.ok": "Read",
  "evidence.remove": "Remove image {n}",
  "evidence.thumb": "Image {n}",
  "evidence.preview": "What we read",
  "evidence.status.unreadable": "Couldn't read any text",
  "evidence.status.refused": "The reader declined this image",
  "evidence.status.unsupported": "Not a PNG, JPEG, WebP or GIF",
  "evidence.status.too_large": "Too big",
  "evidence.status.failed": "Couldn't read it, try again",
  "evidence.limit": "That's the most images you can add here.",
  "evidence.used": "Evidence: {a} from Party A, {b} from Party B",
  "evidence.usedOne": "Images the judges read: {n}",
  "twoSided.badge": "Both sides heard",
  "twoSided.agreed": "What both agree on",
  "twoSided.disputed": "What they dispute",
  "twoSided.finding.a": "Leans toward {name}",
  "twoSided.finding.b": "Leans toward {name}",
  "twoSided.finding.self": "Leans your way",
  "twoSided.finding.unsettled": "Unsettled",
  "twoSided.decisive": "The verdict hinges on this",
  "twoSided.wouldChange": "What would change this verdict",
  "appeal.title": "Add context",
  "card.vs": "vs",
  "card.leanTo": "The panel leaned to {name}",
  "card.leanNone": "The panel didn't lean either way",
  "card.sides": "What each side stands on",
  "card.claims": "How each side got there",
  "card.appeal": "Add context & appeal",
  "home.example": "Try an example",
  "home.yourPlaceholder": "What's the problem?",
  "home.addContext": "Add context",
  "home.addTheirSide": "Add their side",
  "home.addSide": "Add another side",
  "home.removeTheirSide": "Remove their side",
  "home.sendLink": "Send link",
  "home.clear": "Clear",
  "home.theirSide": "Their side",
  "home.theirName": "Their name",
  "home.theirPlaceholder": "What do they say? Write it the way they would.",
  "home.theirSideLabel": "Their side of the argument",
  "home.yourSideLabel": "Your side of the argument",
  "home.says": "{name} says:",
  "home.mySide": "My side:",
  "home.otherSide": "Their side:",
  "appeal.lead":
    "Uses 1 verdict.",
  "appeal.placeholder": "What did the judges miss? A fact, a message, or what was actually agreed.",
  "appeal.submit": "Re-judge with my context",
  "appeal.sending": "Anonymizing your context…",
  "appeal.judging": "The judges are looking at everything again…",
  "appeal.upsell": "Something missing? Add context for 1 verdict.",
  "appeal.signIn": "Sign in to add context",
  "appeal.used": "You've already added context to this case.",
  "appeal.limit": "You've added context twice. That's the limit for one verdict.",
  "appeal.busy": "The judges are re-judging right now.",
  "appeal.outcome.upheld": "Verdict stands",
  "appeal.outcome.overturned": "Verdict flipped",
  "appeal.outcome.changed": "Verdict changed",
  "appeal.by": "After new context from {name}",
  "appeal.bySelf": "After your new context",
  "appeal.generic.upheld": "The new context didn't change the outcome.",
  "appeal.generic.overturned": "The new context flipped the outcome.",
  "appeal.generic.changed": "The new context changed the verdict.",
  "appeal.previous": "Earlier verdict",
  "appeal.failed": "The re-judge didn't go through. Your credit is back; you can try again.",
  "appeal.refused": "The judges wouldn't re-judge with that context. Your credit is back.",
  "appeal.history": "Verdict history",
  "faq.both.q": "Can the other person tell their side?",
  "faq.both.a":
    "Yes, once you sign in. Pick “Both sides” and you get a private link to send them. They write their side without an account, and neither of you sees the other's text until the verdict. You can get a verdict on your side alone at any time, and the link stops working after 7 days.",
  "faq.both.premium":
    "The case uses 1 verdict, which comes back if they don't answer. After the verdict each of you can add context once and have it re-judged (1 verdict).",
  "faq.evidence.q": "Can I add screenshots?",
  "faq.evidence.a":
    "Yes, up to three per side, like a chat or a receipt. Each image goes to an outside AI service once so its text can be read. The judges see a version with the names hidden. We keep the text read from the image, encrypted, with your original; the image itself is never stored. Screenshots can be cropped or out of context, so the judges treat them as strong evidence, not proof.",
  "about.casesTitle": "Hearing both sides",
  "about.cases1":
    "Two-sided cases: sign in, write your side and send a private link. The other person writes theirs without seeing yours, and the judges weigh both accounts: what they agree on, what they dispute, and what evidence would change the verdict.",
  "about.cases2": "If nobody answers within 7 days, the link stops working. You can still get a verdict on your side alone.",
  "about.premiumTitle": "Extras",
  "about.premium2":
    "Evidence: add screenshots of chats or documents. We read the text in them, hide the names and throw the image away.",
  "about.premium3":
    "Appeals: after a verdict, each person can add context once. The judges look at everything again and say whether the verdict stands, flipped or changed. Earlier verdicts stay viewable.",
  "about.premium4":
    "A two-sided case uses 1 verdict. It is held when you send the link and comes back if nobody answers within 7 days.",
  "pricing.premium.f5": "Screenshot evidence, read and then thrown away, at no extra cost",
  "pricing.premium.f6": "Add context after a verdict and get it re-judged (1 verdict)",
  "pricing.premium.f7": "Hear both sides: send the other person a private link to tell theirs",
  // Intentionally language-invariant: each aria label is written in the
  // language of the audience it serves (the TR side speaks to Turkish
  // readers, the EN side to English readers), whatever the current lang.
  "langToggle.toTr": "Türkçeye geç",
  "langToggle.toEn": "Switch to English",
  "shared.subtitleHidden": "Names hidden",
  "shared.ownKicker": "Your verdict",
  "removed.title": "This verdict was removed",
  "removed.body": "Its share link no longer works.",
  "removed.cta": "Settle your own argument",
  "unavailable.title": "This verdict can't be shown right now",
  "unavailable.body": "Try again in a minute.",
  "unavailable.cta": "Go to Judge",
  "error.removed": "This was removed. Its link no longer works.",
  "error.names_unavailable": "Names can't be saved right now. Try again later.",
  "error.update_required": "This case has more than two sides. Update the app to open it.",
  "verdict.remove": "Remove this verdict",
  "verdict.remove.confirm":
    "Remove what you wrote, the names and the display names? The share link and its preview image stop loading for everyone (previews already posted in chats may still show until those apps refresh them). This can't be undone.",
  "verdict.remove.yes": "Yes, remove it",
  "verdict.removed": "Removed. The link no longer works.",
  "verdict.removeFailed": "We couldn't remove it just now. Mind trying again?",
  "case.remove": "Remove this case",
  "case.remove.confirm":
    "Remove your original text, the names and your display name from this case? The case's share links stop working for everyone (previews already posted in chats may still show until those apps refresh them). This can't be undone.",
  "case.remove.yes": "Yes, remove it",
  "case.removed": "This case was removed.",
  "case.removedBanner": "This case was removed. Its links no longer work.",
  "case.sideRemoved": "Removed at this person's request.",
  "case.originalTitle": "Your side as you wrote it",
  "case.appealOriginal": "Your added context as you wrote it",
  "case.displayName": "Your name on the shared verdict",
  "case.displaySave": "Save name",
  "respond.remove": "Remove my side",
  "respond.remove.confirm":
    "Remove your original text and your display name? The case's share links stop working (previews already posted in chats may still show until those apps refresh them). This can't be undone.",
  "names.title": "Names on the shared page",
  "names.you": "Your name",
  "names.show": "Show names on the shared page",
  "names.save": "Save",
  "names.saveShare": "Save and share",
  "names.edit": "Edit names",
  "names.saved": "Names saved.",
  "names.failed": "We couldn't save the names. Try again.",
  "names.invalid": "Use 1 to 40 characters, and not a label such as Party A.",
  "owner.original": "What you wrote",
  "owner.answers": "Your answers to the questions",
  "owner.extras": "Your answers and screenshots",
  "owner.skipped": "(skipped)",
  "owner.evidence": "Text read from your screenshots",
  "owner.notStored": "What you wrote isn't stored for this verdict.",
  "owner.unreadable": "What you wrote can't be shown right now.",
  "owner.claim": "Keep this verdict in your account",
  "owner.claimed": "This verdict is in your account now.",
  "owner.case": "This verdict belongs to a case. Change its names or remove it on the case page.",
  "owner.caseRespondent":
    "This verdict belongs to a case you answered. To change your name or remove your side, open the invite link you answered from.",
  "owner.caseLink": "Open the case",
  "account.verdicts.removed": "Removed",
  "shell.history": "History",
  "shell.new": "New argument",
  "shell.gamify": "Gamify",
  "shell.today": "Today",
  "shell.week": "This week",
  "shell.earlier": "Earlier",
  "shell.empty": "No verdicts yet.",
  "shell.search": "Search",
  "shell.noMatches": "No matches.",
  "shell.loading": "Loading your history…",
  "shell.loadFailed": "We couldn't load your history.",
  "shell.loadMore": "Show more",
  "shell.removeAll": "Remove all",
  "shell.removeConfirm":
    "Remove {n} verdicts from your account? What you wrote and the names are erased and their share links stop working, on every device. This can't be undone.",
  "shell.removeLinksConfirm": "Remove {n} links? They stop working everywhere. This can't be undone.",
  "shell.removeFailed": "Couldn't remove {n} of them. Check your connection and try again.",
  "shell.untitled": "Untitled verdict",
  "shell.local": "These are saved in this browser only.",
  "shell.localSignIn": "Sign in to see your verdicts on any device",
  "shell.case.waiting": "Waiting for reply",
  "shell.case.judging": "Being judged",
  "shell.case.judged": "Judged",
  "shell.case.failed": "Didn't finish",
  "shell.case.expired": "Expired",
  "history.state.judging": "Judges thinking",
  "history.state.rejudging": "Judges thinking again",
  "history.state.failed": "Didn't finish",
  "history.state.rejudgeFailed": "New context didn't go through",
  "history.state.waiting": "Waiting for {name} to answer",
  "history.state.waitingOther": "Waiting for the other side to answer",
  "history.state.expired": "Link expired",
  "history.state.removed": "Removed",
  "history.state.removedBy": "Removed by {name}",
  "history.state.removedByOther": "Removed by the other side",
  "history.state.ready": "Verdict ready",
  "history.contextAdded": "After new context",
  "history.yourMove": "Your turn",
  "history.answered": "You answered",
  "thread.label": "This argument",
  "thread.you": "You wrote",
  "written.you": "What you wrote",
  "written.each": "What each side wrote",
  "written.yours": "You",
  "thread.judges": "The judges",
  "thread.placeholder": "What's the argument? Who says what, and why?",
  "thread.placeholderTwoSided": "What happened, from where you stand?",
  "thread.options": "Options",
  "thread.judgesAgree": "Judges · {n} of {total} agree",
  "thread.judgesSplit": "Judges · split",
  "home.kicker": "New case",
  "home.title": "State your case.",
  "home.step.argument": "The argument",
  "home.step.ruling": "Ruling",
  "home.invite": "Or invite the other side to tell theirs",
  "home.oneSide": "Judge just my side instead",
  "home.left.one": "1 verdict left",
  "home.left.other": "{n} verdicts left",
  "home.monthLeft": "{n} of {cap} left this month",
  "home.out": "No verdicts left.",
  "home.pricing": "See pricing",
  "verdict.noMajority": "Judges split",
  "stamp.split": "Split",
  "stamp.conditional": "Conditional",
  "stamp.tooClose": "Too close",
  "stamp.dissolved": "Dissolved",
  "bestPoint.of": "{name}'s best point",
  "bestPoint.self": "Your best point",
  "footer.terms": "Terms",
  "signin.legalTerms": "Terms",
  "age.title": "Your date of birth",
  "age.lead": "Judge is for ages 13 and up, and a few settings depend on age. You only enter this once.",
  "age.continue": "Continue",
  "age.confirmDate": "You entered {date}. Is that right?",
  "age.confirmYes": "Confirm",
  "age.change": "Change",
  "age.failed": "We couldn't save that. Mind trying again?",
  "age.blockedTitle": "Judge is for ages 13 and up",
  "age.blocked": "This account can't use Judge, because Judge is only for people 13 and older.",
  "age.blockedContact": "Think this is a mistake? Email {email}.",
  "age.approvalTitle": "A parent has to approve this",
  "age.approval": "Google Play is waiting for a parent or guardian to approve a change to Judge. Once they have, check again.",
  "age.where": "Where do you live?",
  "age.whereWhy": "Where you live decides whether a parent has to say yes.",
  "age.quebec": "Do you live in Quebec?",
  "age.yes": "Yes",
  "age.no": "No",
  "age.parentTitle": "A parent or guardian has to say yes",
  "age.parentLead": "Enter their email. We'll send them a link to approve.",
  "age.parentEmail": "Parent or guardian email",
  "age.parentSend": "Send link",
  "age.parentWaitTitle": "Waiting for your parent",
  "age.parentSentTo": "We sent a link to {email}. It works for 14 days.",
  "age.parentExpired": "The link expired.",
  "age.parentResendAt": "You can send it again at {time}.",
  "age.parentResend": "Send again",
  "age.parentChange": "Use another email",
  "age.parentCancel": "Cancel",
  "age.parentDelete": "Without a yes, the account is deleted on {date}.",
  "age.parentDeclinedTitle": "Your parent said no",
  "age.parentDeclined": "The account will be deleted on {date}. You can delete it now.",
  "age.parentRevokedTitle": "Your parent took back their yes",
  "age.parentRevoked": "The account is locked and will be deleted on {date} unless a parent approves again.",
  "age.regionTitle": "Judge is for 18 and over where you live",
  "age.region": "This follows Brazilian law. Your account opens on your 18th birthday.",
  "age.regionContact": "Live somewhere else? Email {email}.",
  "parent.title": "{name} wants to use Judge",
  "parent.pageTitle": "A parent's yes",
  "parent.lead": "{name} wants to use Judge. Where they live, we need a parent's yes before their account can do anything.",
  "parent.what":
    "Judge settles arguments. You describe a disagreement, and an outside AI service writes a verdict on who has the stronger case. Others can be invited to give their side.",
  "parent.rulesTitle": "For anyone under 18, Judge:",
  "parent.rule1": "shows no ads and keeps no usage statistics",
  "parent.rule2": "never uses their writing to improve the service",
  "parent.rule3": "shows Party A and Party B instead of names on shared verdicts",
  "parent.rule4": "keeps their date of birth only until they turn 18",
  "parent.tick": "I am {name}'s parent or legal guardian.",
  "parent.approve": "Approve",
  "parent.decline": "Decline",
  "parent.withdraw": "Withdraw",
  "parent.someone": "Someone",
  "parent.approvedDone": "Approved. {name} can now use Judge.",
  "parent.declinedDone": "Declined. The account will be deleted.",
  "parent.withdrawnDone": "Withdrawn. The account is locked.",
  "parent.withdrawTitle": "Withdraw your consent for {name}?",
  "parent.withdrawLead": "This locks the account. It is deleted after 30 days unless you approve again.",
  "error.password_wrong": "That password isn't right.",
  "error.password_required": "Enter your current password.",
  "error.reauth_required": "Sign out and sign in again, then delete your account.",
  "error.age_blocked": "Judge is only for people 13 and older.",
  "error.age_unconfirmed": "Confirm your age to continue.",
  "error.age_region": "Judge is only for people 18 and older where you live.",
  "error.age_parent_pending": "A parent has to say yes first.",
  "error.parent_email": "Use a parent's own email address.",
  "error.parent_declined": "Your parent said no.",
  "error.parent_wait": "Wait a bit before sending it again.",
  "error.parent_limit": "That's the most we can send. Ask your parent to check their inbox.",
  "error.parent_conflict": "That changed just now. Try again.",
  "error.parent_link": "This link doesn't work. It may have expired or been used.",
  "error.age_set": "Your date of birth is already saved.",
  "error.not_for_teens": "Not available for this account.",
  "error.agreement_required": "Agree to the private details notice to continue.",
  "terms.title": "Terms of Use",
  "terms.kicker": "The rules",
  "terms.lead":
    "Short version: Judge is for people 13 and older, it's for fun and clearer thinking, and the AI can be wrong. Be fair to the people you write about and the people you meet here.",
  "terms.updated": "Last updated {date}",
  "terms.whoTitle": "Who can use Judge",
  "terms.who":
    "Judge is run by Alazy Inc., a corporation in Ontario, Canada, {address}.\nJudge is for people 13 and older. When you first sign in we ask for your date of birth, once. If you are under 13, you can't use Judge, and we close any account we learn belongs to someone under 13. If you are 13 to 17, some things work differently to keep you safe: we keep no usage events tied to your account, share pages show Party A and Party B instead of names, you can't turn on Help improve Judge, and every friend request to you needs your approval. In some places a parent has to agree before a teen's account works: in Quebec at 13, and in parts of the EU and the EEA. In Brazil, Judge is for people 18 and older. If you are under 18, or under the age of majority where you live, a parent or guardian must agree to these terms for you, and should agree before you buy.\nYou need an account to get a verdict and to answer someone else's case. One account is for one person. Keep your sign-in to yourself.",
  "terms.whatTitle": "What Judge is",
  "terms.what":
    "Judge gives AI verdicts on everyday arguments, for fun and for thinking a bit more clearly. It is not legal, medical or financial advice. The verdicts come from an outside AI service and can be wrong, so don't rely on them for decisions that matter. Judge is not for emergencies. If you or someone else is in danger, talk to someone you trust or call a local helpline.",
  "terms.contentTitle": "Your content",
  "terms.content":
    "What you write stays yours. You let us use it as far as we need to run the service: to store it, take the names out, have it judged and show it where you share it. In a case, the other sides see the anonymized version after the verdict, and anyone with the share link sees the verdict as described in the privacy policy. Don't send other people's private information that you have no right to share, and nothing illegal, threatening or abusive.",
  "terms.friendsTitle": "Friends",
  "terms.friends":
    "Friends is optional. You join by choosing a username. Your username and display name are shown to everyone who finds you, so don't use your real name, an email address, a phone number or a link unless you want that shown. Don't take a name that copies someone else, pretends to be Judge or staff, or is offensive. We may change or remove a name that is.\nEvery friend request needs the other person's approval. Don't send requests or cases to people who haven't asked for them, and don't use Friends to harass, pressure or contact someone who has declined or blocked you. A case you send to a friend gives them the case's invite link. Unfriending doesn't take that link back. Limits apply to requests and to cases sent (see the privacy policy).\nYou can leave Friends at any time. Your username is then held for 30 days.",
  "terms.reportsTitle": "Report and Block",
  "terms.reports":
    "You can report a verdict, another side's text in a case, or a person in Friends, and you can block a person. Don't use Report to harass someone or to send false reports. A person reads every report. If something breaks these terms, we remove it, and we may warn the person, limit their account or close it. We apply these rules the same way to everyone. If you report private images shared without consent, we take them down, and the same content, no later than 48 hours after your report. You can also email {email} about content or a person, or to say we got it wrong. A report is not an emergency line: if someone is in danger, contact a local helpline or the emergency services.",
  "terms.purchasesTitle": "Purchases",
  "terms.purchases":
    "Everything in Judge is paid except one free verdict for each new account. You can buy credit packs and a monthly plan. In the apps they are bought through the App Store or Google Play. On the website they are bought through Stripe. You always see the price before you pay. Where tax applies it is included in the price or added at checkout, depending on where you are. A verdict, or a case with any number of sides, costs one credit. Each side of a case can appeal once, for one more credit. If you have no credit, Judge offers you a purchase on the spot.\nThe monthly plan includes up to {cap} verdicts in each billing period. It renews automatically every month until you cancel it: in the store's subscription settings, or on the website in Manage subscription, at least 24 hours before it renews. If a renewal fails, your access ends at the end of the period you paid for. There is no grace period. Credits and the plan are on your account and work on the website, in the iPhone app and in the Android app. They don't move to another account.\nIf Judge can't judge your text, or your verdict fails, you don't use a credit. Refunds of store purchases go through Apple or Google. For a website purchase, email {email}. When a purchase is refunded, unused credits from it are taken back and a refunded plan ends; verdicts you already used stay used. Credits have no cash value and can't be sold or given away. When you delete your account, your credits and plan are lost. We don't refund them, except where the law says we must.",
  "terms.fairUseTitle": "Fair use",
  "terms.fairUse":
    "The monthly plan includes up to {cap} verdicts a month. A free verdict is limited to one a day for each browser or device. Don't get around limits, run Judge by script, resell it, or use it to harass someone. Don't put content in Judge that is illegal, sexual content involving anyone under 18, private images of someone shared without their consent, or content that encourages suicide, self-harm or an eating disorder. Judge won't judge such content, and we may remove it.\nIf you break these terms we may remove content, suspend an account or close it, and we tell you why when we can. We close an account at once if we learn it belongs to someone under 13. If you think we got it wrong, email {email} and a person will look at it. You can delete your account at any time.",
  "terms.languageTitle": "Translations",
  "terms.language":
    "Judge's terms and privacy policy are written in English. Other languages are a convenience. If they differ, the English version applies.",
  "terms.asIsTitle": "No guarantees",
  "terms.asIs":
    "Judge is provided as is: we can't promise it is always available, free of errors or right. As far as the law allows, we are not responsible for what comes of relying on a verdict.",
  "terms.changesTitle": "Changes",
  "terms.changes":
    "We may update these terms. The date at the top shows when they last changed, and if you keep using Judge after a change, the new terms apply.",
  "terms.contactTitle": "Contact",
  "terms.contact": "Questions about these terms? Email {email}. Judge is run by Alazy Inc., {address}.",
  "report.action": "Report",
  "report.title": "Report this",
  "report.titlePerson": "Report {name}",
  "report.lead": "What's wrong with it?",
  "report.reason.harassment": "Harassment or bullying",
  "report.reason.hate": "Hate",
  "report.reason.sexual": "Sexual content",
  "report.reason.intimate_image": "Private images shared without consent",
  "report.reason.self_harm": "Self-harm",
  "report.reason.violence": "Violence or threats",
  "report.reason.spam": "Spam",
  "report.reason.username": "Offensive or misleading name",
  "report.reason.other": "Something else",
  "report.noteLabel": "Anything else we should know? (optional)",
  "report.notePlaceholder": "A few words",
  "report.noteCount": "{n} / 1000",
  "report.submit": "Send report",
  "report.sending": "Sending…",
  "report.sent": "Report sent. Thank you.",
  "report.sentHelp": "We read every report.",
  "report.failed": "We couldn't send that. Try again.",
  "report.limit": "You've sent a lot of reports today. Try again tomorrow.",
  "report.unavailable": "You can't report this.",
  "report.selfHarmHelp": "If you or someone else is in danger, talk to someone you trust or a local helpline.",
  "report.intimateHelp": "We'll look at this first.",
  "block.action": "Block",
  "block.confirmTitle": "Block {name}?",
  "block.confirmTitleSide": "Block {label}?",
  "block.confirmBody": "They won't be able to send you invites or friend requests. We won't tell them.",
  "block.confirmBodySide": "Their invite link to you closes, and they can't send you invites or friend requests. We won't tell them.",
  "block.yes": "Block",
  "block.done": "Blocked.",
  "block.failed": "We couldn't block them. Try again.",
  "block.listTitle": "Blocked",
  "block.listEmpty": "Nobody blocked.",
  "block.listFrom": "Blocked from a case",
  "block.since": "Blocked {date}",
  "block.unblock": "Unblock",
  "block.unblockConfirm": "Unblock {name}?",
  "block.unblockBody": "They'll be able to reach you again. Old requests and invites don't come back.",
  "block.unblocked": "Unblocked.",
  "block.unblockFailed": "We couldn't unblock them. Try again.",
  "friends.title": "Friends",
  "friends.intro": "Send cases to people you know.",
  "friends.join": "Choose a username",
  "friends.usernameLabel": "Username",
  "friends.usernameHint": "Letters, numbers and _. 3 to 20 characters.",
  "friends.nameLabel": "Name (optional)",
  "friends.nameHint": "Shown with your username. Everyone who finds you sees both.",
  "friends.nameNote": "Use a name, not your email or phone number.",
  "friends.save": "Save",
  "friends.available": "{username} is free.",
  "friends.username.taken": "That username is taken.",
  "friends.username.unavailable": "You can't use that username.",
  "friends.username.invalid": "Use 3 to 20 letters, numbers or _, starting with a letter.",
  "friends.name.unavailable": "You can't use that name.",
  "friends.name.tooLong": "Keep it to {n} characters.",
  "friends.wait": "You can change your username again in {time}.",
  "friends.profileSaved": "Saved.",
  "friends.profileEdit": "Edit profile",
  "friends.leave": "Leave Friends",
  "friends.leaveConfirm": "Leave Friends? Your friends, requests and code are deleted. Your username is held for 30 days.",
  "friends.leaveYes": "Leave",
  "friends.leaveFailed": "We couldn't do that. Try again.",
  "friends.needDob": "Add your date of birth to use Friends.",
  "friends.gateHeld": "Friends isn't available on this account.",
  "friends.loadFailed": "We couldn't load Friends. Try again.",
  "friends.add": "Add a friend",
  "friends.searchLabel": "Username",
  "friends.searchPlaceholder": "Their exact username",
  "friends.search": "Find",
  "friends.notFound": "No one has that username.",
  "friends.add.button": "Add friend",
  "friends.add.sent": "Request sent",
  "friends.add.friends": "Friends",
  "friends.add.received": "Wants to be friends",
  "friends.add.self": "That's you.",
  "friends.sentToast": "Request sent.",
  "friends.nowFriends": "You're now friends with {username}.",
  "friends.requestFailed": "We couldn't send that. Try again.",
  "friends.needProfile": "Choose a username first.",
  "friends.code.title": "Your friend code",
  "friends.code.lead": "Share it so people can add you. It doesn't expire.",
  "friends.code.copy": "Copy code",
  "friends.code.share": "Share link",
  "friends.code.copied": "Copied",
  "friends.code.shareText": "Add me on Judge.",
  "friends.code.reset": "Make a new code",
  "friends.code.resetConfirm": "Your old code and link stop working. Make a new one?",
  "friends.code.resetYes": "Yes, make a new code",
  "friends.code.resetDone": "New code made. The old one is off.",
  "friends.code.enter": "Have a code?",
  "friends.code.entryLabel": "Friend code",
  "friends.code.entrySubmit": "Look up",
  "friends.code.invalid": "That code doesn't work.",
  "friends.code.own": "That's your own code.",
  "friends.code.preview": "{name} (@{username})",
  "friends.code.previewNoName": "@{username}",
  "friends.link.signInFirst": "Sign in to add {name} (@{username}).",
  "friends.link.signInFirstNoName": "Sign in to add @{username}.",
  "friends.requests.title": "Requests",
  "friends.requests.empty": "No requests.",
  "friends.requests.accept": "Accept",
  "friends.requests.decline": "Decline",
  "friends.requests.cancel": "Cancel request",
  "friends.requests.sentTitle": "Sent",
  "friends.requests.via.code": "Used your code",
  "friends.requests.accepted": "You're now friends.",
  "friends.requests.declined": "Declined.",
  "friends.requests.cancelled": "Request cancelled.",
  "friends.requests.gone": "That request isn't there anymore.",
  "friends.requests.failed": "We couldn't do that. Try again.",
  "friends.list.title": "Your friends",
  "friends.list.empty": "No friends yet. Add someone with their username or your code.",
  "friends.list.count": "{n} of 300",
  "friends.list.since": "Friends since {date}",
  "friends.list.sendCase": "Send a case",
  "friends.list.unfriend": "Remove friend",
  "friends.list.unfriendConfirm": "Remove {username} from your friends? We won't tell them.",
  "friends.list.unfriendBody": "A case link they already opened still works. Block them to close it.",
  "friends.list.unfriendYes": "Remove",
  "friends.list.removed": "Removed.",
  "friends.list.manage": "Manage",
  "friends.send.action": "Send to a friend",
  "friends.send.title": "Send to a friend",
  "friends.send.lead": "They get the invite in Friends. They still choose whether to answer.",
  "friends.send.empty": "Add a friend first.",
  "friends.send.sent": "Sent to {username}.",
  "friends.send.alreadySent": "Already sent to {username}.",
  "friends.send.withdraw": "Withdraw",
  "friends.send.withdrawn": "Withdrawn.",
  "friends.send.noRoom": "Everyone this case can take has been invited.",
  "friends.send.closed": "This case isn't waiting for anyone anymore.",
  "friends.send.limit": "You've sent a lot of cases. Try again later.",
  "friends.send.failed": "We couldn't send that. Try again.",
  "friends.cases.title": "Cases from friends",
  "friends.cases.empty": "None right now.",
  "friends.cases.from": "From {username}",
  "friends.cases.sides": "{n} sides",
  "friends.cases.expires": "Open until {date}",
  "friends.cases.open": "Open",
  "friends.cases.decline": "Decline",
  "friends.cases.declined": "Declined.",
  "friends.cases.closed": "This case isn't open anymore.",
  "friends.limit.friends": "You've reached 300 friends. Remove someone to add more.",
  "friends.limit.theirs": "We couldn't add them.",
  "friends.limit.requests": "You've sent a lot of requests. Try again later.",
  "friends.limit.pending": "You have a lot of requests waiting. Cancel some to send more.",
  "friends.limit.search": "Too many searches. Wait a bit and try again.",
  "friends.limit.code": "Too many tries. Wait a bit and try again.",
  "friends.limit.profile": "Too many changes. Try again later.",
  "email.friendRequest.subject": "You have a friend request",
  "email.friendRequest.intro": "{name} (@{username}) sent you a friend request on Judge.",
  "email.friendRequest.introNoName": "@{username} sent you a friend request on Judge.",
  "email.friendRequest.button": "See the request",
  "email.friendRequest.note": "You're getting this because friend emails are on for your account.",
  "email.friendCase.subject": "A friend sent you a case",
  "email.friendCase.intro": "{name} (@{username}) sent you a case on Judge. Open it to take a side.",
  "email.friendCase.introNoName": "@{username} sent you a case on Judge. Open it to take a side.",
  "email.friendCase.button": "Open the case",
  "email.friendCase.note": "You're getting this because friend emails are on for your account.",
  "email.friend.unsubscribe": "Turn off friend emails",
  "email.friend.unsubscribed": "Friend emails are off. You'll still get notifications in the app.",
  "email.friend.unsubscribeFailed": "We couldn't turn that off. Open Settings in the app and switch it off there.",
  "upgrade.action": "Upgrade",
  "upgrade.title": "Upgrade",
  "upgrade.plan.title": "Monthly plan",
  "upgrade.plan.price": "{price} a month",
  "upgrade.plan.cap": "Up to {n} verdicts each billing period",
  "upgrade.plan.cta": "Get the monthly plan",
  "upgrade.packs.title": "Or buy verdicts",
  "upgrade.packs.lead": "Each verdict uses one credit.",
  "upgrade.pack.buy": "Buy",
  "upgrade.failed": "We couldn't load the plans. Try again.",
  "upgrade.unavailable": "Buying isn't available here right now.",
  "billing.title": "Billing",
  "billing.plan": "Monthly plan",
  "billing.status.active": "Active",
  "billing.status.cancelling": "Ends {date}",
  "billing.status.past": "Payment failed",
  "billing.renews": "Renews {date}",
  "billing.manage.web": "Manage billing",
  "billing.manage.apple": "Manage in the App Store",
  "billing.manage.google": "Manage in Google Play",
  "billing.source.stripe": "Billed on the website",
  "billing.source.apple": "Billed through the App Store",
  "billing.source.google": "Billed through Google Play",
  "billing.otherPlatform": "Manage this plan where you bought it: the App Store, Google Play or the website.",
  "billing.openFailed": "We couldn't open that. Try again.",
  "billing.loadFailed": "We couldn't load your plan. Try again.",
  "usage.title": "Usage",
  "usage.period": "This billing period",
  "usage.used": "{used} of {cap} verdicts used",
  "usage.left": "{n} left",
  "usage.extra": "Extra credits",
  "usage.extra.value": "{n}",
  "usage.renews": "Renews {date}",
  "usage.resets": "Your verdicts reset on {date}.",
  "usage.full": "You've used this period's verdicts. More on {date}.",
  "usage.fullExtra": "Your extra credits still work.",
  "usage.loadFailed": "We couldn't load your usage. Try again.",
  "settings.notifications": "Notifications",
  "notify.answered": "They answered",
  "notify.verdict": "Verdict ready",
  "notify.friendRequest": "Friend requests",
  "notify.friendCase": "Cases from friends",
  "notify.failed": "Verdicts that couldn't finish",
  "notify.badge": "Show a count on the app icon",
  "notify.footer": "Push notifications never show what your case says.",
  "notify.permission.title": "Get a ping",
  "notify.permission.body": "Get a ping when a verdict is ready or someone answers.",
  "notify.permission.on": "Turn on",
  "notify.permission.later": "Not now",
  "notify.denied": "Notifications are off in system settings.",
  "notify.openSettings": "Open settings",
  "notify.unavailable": "Notifications aren't available on this device.",
  "notify.channel": "Judge updates",
  "notify.failedSave": "We couldn't save that. Try again.",
  "notify.badgeNote": "Clear the count by opening the app.",
  "notify.column.push": "Push",
  "notify.column.email": "Email",
  "email.friendAccepted.subject": "Your friend request was accepted",
  "email.friendAccepted.intro": "{name} (@{username}) accepted your friend request on Judge.",
  "email.friendAccepted.introNoName": "@{username} accepted your friend request on Judge.",
  "email.friendAccepted.button": "See your friends",
  "email.friendAccepted.note": "You're getting this because friend emails are on for your account.",
} as const;

export type Key = keyof typeof en;

/** A translation of the interface, one file per language under lib/locales. */
export type Locale = {
  /**
   * How the judges should write this language, in English, for the model
   * prompts: the register (Turkish: informal "sen", never "siz"), what the
   * party labels are in prose, grammar the cards depend on (the conditional
   * clause after "If"), punctuation and number conventions. One short
   * paragraph of plain sentences.
   */
  voice: string;
  /** Every key of the English table, nothing else. The privacy or terms
   * page's strings may be left out as a whole: that page then shows in
   * English. */
  strings: Strings;
  /** On a translated privacy or terms page, one line saying the English
   * version applies where the two differ. */
  legalNotice?: string;
  /** Extra forms of the count strings, by plural category (see COUNT_KEYS). */
  plurals?: Partial<Record<CountKey, PluralForms>>;
  /** The emails, same fields as English (lib/email.ts). */
  email: EmailCopy;
};

/** The privacy and terms pages' strings, which a locale may leave to
 * English, a whole page at a time. */
export type LegalPage = "privacy" | "terms";
export type LegalKey = Extract<Key, `${LegalPage}.${string}`>;

export type Strings = Record<Exclude<Key, LegalKey>, string> & Partial<Record<LegalKey, string>>;

/**
 * Strings whose {n} counts the thing they name. A language whose nouns take
 * more than a singular and a plural (Russian "2 минуты" but "5 минут") gives
 * them extra forms by Intl.PluralRules category; the base string is the
 * "other" form and stands in for any form left out. Most callers pick a
 * separate singular key for 1; the ones in COUNTS_FROM_ONE are handed 1
 * itself ("1 of 5 left"), so those need a "one" form wherever the
 * language has one.
 */
export const COUNT_KEYS = [
  "judgesVoted.other",
  "wait.minutes",
  "wait.hours",
  "pricing.pack",
  "pricing.monthly.cap",
  "evidence.hint",
  "home.left.other",
  "home.monthLeft",
  "thread.judgesAgree",
  "shell.removeConfirm",
  "shell.removeLinksConfirm",
  "shell.removeFailed",
  "friends.cases.sides",
  "usage.left",
] as const satisfies readonly Key[];

export type CountKey = (typeof COUNT_KEYS)[number];

export const COUNTS_FROM_ONE = [
  "home.monthLeft",
  "thread.judgesAgree",
  "shell.removeConfirm",
  "shell.removeLinksConfirm",
  "shell.removeFailed",
  "usage.left",
] as const satisfies readonly CountKey[];

/** English forms for a count of 1; English has no locale file. */
const EN_PLURALS: Partial<Record<CountKey, PluralForms>> = {
  "shell.removeConfirm": {
    one: "Remove this verdict from your account? What you wrote and the names are erased and its share link stops working, on every device. This can't be undone.",
  },
  "shell.removeLinksConfirm": { one: "Remove this link? It stops working everywhere. This can't be undone." },
  "shell.removeFailed": { one: "Couldn't remove it. Check your connection and try again." },
};

export type PluralForms = Partial<Record<Exclude<Intl.LDMLPluralRule, "other">, string>>;

/** Sign-in code and "the other side answered" email copy. The case notice
 * names no one and quotes nothing from the case. */
export type EmailCopy = {
  signInCode: { subject: string; intro: string; expiry: string; ignore: string };
  caseReady: { subject: string; intro: string; button: string; note: string };
  /** `{time}` is the moment of the change, `{email}` the support address. */
  passwordChanged: { subject: string; intro: string; contact: string };
  /** `{name}` is the teen's chosen name. The list, the approve and decline
   * labels and the line about the service are the parent.* strings. */
  parentRequest: { subject: string; hi: string; intro: string; note: string };
  /** The confirmation to a parent who approved; `button` is the withdraw link. */
  parentApproved: { subject: string; intro: string; button: string; note: string };
};

/** The English table, the source every locale is checked against. */
export const EN: Record<Key, string> = en;

/** The part of a locale the browser needs. */
export type Dict = Pick<Locale, "strings" | "plurals" | "legalNotice">;

// Whole locales when downloaded, browser parts when a server page handed them over.
const loaded: Partial<Record<Lang, Dict & Partial<Locale>>> = {};
const pending = new Map<Lang, Promise<void>>();
const listeners = new Set<() => void>();

/** Makes a language's strings readable by t(). The first one registered stays. */
export function registerLocale(lang: Lang, dict: Dict & Partial<Locale>): void {
  if (lang === "en" || loaded[lang]) return;
  loaded[lang] = dict;
  for (const fn of listeners) fn();
}

export function hasStrings(lang: Lang): boolean {
  return lang === "en" || loaded[lang] !== undefined;
}

/** The loaded strings of a language, for a server page to hand to the
 * browser (see LocaleStrings); null for English or when not loaded. */
export function loadedDict(lang: Lang): Dict | null {
  const dict = lang === "en" ? undefined : loaded[lang];
  if (!dict) return null;
  const { strings, plurals, legalNotice } = dict;
  return { strings, ...(plurals ? { plurals } : {}), ...(legalNotice ? { legalNotice } : {}) };
}

/** A loaded language's note on how to write it, for the model prompts. ""
 * for English and for a language that is not loaded. */
export function voiceNote(lang: Lang): string {
  return loaded[lang]?.voice ?? "";
}

/** A loaded language's email copy; null for English or when not loaded. */
export function emailCopy(lang: Lang): EmailCopy | null {
  return loaded[lang]?.email ?? null;
}

/** Fetches an enabled language's strings once. Never rejects: a language
 * that is not enabled, or a failed download (retried on the next call),
 * just leaves t() reading English. */
export function loadLocale(lang: Lang): Promise<void> {
  if (hasStrings(lang)) return Promise.resolve();
  let p = pending.get(lang);
  if (!p) {
    const mod = importLocale(lang);
    if (!mod) return Promise.resolve();
    p = mod.then(
      (m) => registerLocale(lang, m.default),
      () => {
        pending.delete(lang);
      },
    );
    pending.set(lang, p);
  }
  return p;
}

/** Every enabled language. Server code awaits this before writing text in
 * a language other than English. */
export async function loadLocales(): Promise<void> {
  await Promise.all(ENABLED.map(loadLocale));
}

/** Called whenever a language's strings arrive. */
export function subscribeLocales(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const pluralRules = new Map<Lang, Intl.PluralRules>();

/** The plural category of `n` in `lang` ("one", "few", "many", ...). */
export function pluralCategory(lang: Lang, n: number): Intl.LDMLPluralRule {
  let rules = pluralRules.get(lang);
  if (!rules) {
    rules = new Intl.PluralRules(langTag(lang));
    pluralRules.set(lang, rules);
  }
  return rules.select(n);
}

/** Look up a string and interpolate `{var}` slots. Unknown braces are left
 * alone. A numeric `n` picks the language's plural form of a count string.
 * A language whose strings are not loaded reads English. */
export function t(lang: Lang, key: Key, vars?: Record<string, string | number>): string {
  const dict = loaded[lang];
  let s: string = dict?.strings[key] ?? en[key];
  const forms = lang === "en" ? EN_PLURALS[key as CountKey] : dict?.plurals?.[key as CountKey];
  if (forms && typeof vars?.n === "number") {
    const category = pluralCategory(lang, vars.n);
    if (category !== "other") s = forms[category] ?? s;
  }
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.split(`{${k}}`).join(String(v));
    }
  }
  return s;
}

/** The language a legal page shows in: `lang` when its locale has the
 * page, else English. */
export function legalLang(lang: Lang, page: LegalPage = "privacy"): Lang {
  return loaded[lang]?.strings[`${page}.title`] !== undefined ? lang : "en";
}

/** The "English version applies" line for a translated legal page, if the
 * locale has one. */
export function legalNotice(lang: Lang, page: LegalPage = "privacy"): string | null {
  return (legalLang(lang, page) === lang && loaded[lang]?.legalNotice) || null;
}

/** The name of language `of` in the words of `ui` ("Turkish", "İngilizce").
 * English and Turkish have their own strings; the rest come from Intl. */
export function languageName(ui: Lang, of: Lang): string {
  if (of === "en" || of === "tr") return t(ui, of === "tr" ? "respond.lang.tr" : "respond.lang.en");
  return new Intl.DisplayNames([langTag(ui)], { type: "language" }).of(of) ?? LANGS[of].native;
}

/** Claim-kind tag labels, shared by ArgumentMap and the judging checklist. */
export const KIND_KEY = {
  fact: "kind.fact",
  value: "kind.value",
  definition: "kind.definition",
  logic: "kind.logic",
} as const satisfies Record<ClaimKind, Key>;

/**
 * API error `code` → dictionary key. The route sends a stable machine code
 * alongside its English `error` text; the client localizes from the code.
 */
export const ERROR_KEY_BY_CODE: Partial<Record<string, Key>> = {
  invalid: "error.invalid",
  too_short: "error.too_short",
  too_long: "error.too_long",
  not_configured: "error.not_configured",
  quota: "error.quota",
  unavailable: "error.unavailable",
  rate_limited: "error.rate_limited",
  daily_cap: "error.daily_cap",
  captcha_failed: "error.captcha_failed",
  signin_required: "error.signin_required",
  premium_required: "error.premium_required",
  no_credits: "error.no_credits",
  fair_use: "error.fair_use",
  in_progress: "error.in_progress",
  bad_origin: "error.bad_origin",
  not_found: "error.not_found",
  case_closed: "error.case_closed",
  seat_moved: "error.seat_moved",
  case_expired: "error.case_expired",
  appeal_used: "error.appeal_used",
  appeal_limit: "error.appeal_limit",
  not_party: "error.not_party",
  own_case: "error.own_case",
  too_large: "error.too_large",
  unsupported_media: "error.unsupported_media",
  too_many_files: "error.too_many_files",
  evidence_invalid: "error.evidence_invalid",
  anonymize_failed: "error.anonymize_failed",
  removed: "error.removed",
  names_unavailable: "error.names_unavailable",
  update_required: "error.update_required",
  age_blocked: "error.age_blocked",
  age_unconfirmed: "error.age_unconfirmed",
  age_region: "error.age_region",
  age_parent_pending: "error.age_parent_pending",
  parent_email: "error.parent_email",
  parent_declined: "error.parent_declined",
  parent_wait: "error.parent_wait",
  parent_limit: "error.parent_limit",
  parent_conflict: "error.parent_conflict",
  parent_link: "error.parent_link",
  age_set: "error.age_set",
  // Friends codes share the generic texts until the clients get their own (with every language).
  username_invalid: "error.invalid",
  username_unavailable: "error.invalid",
  username_taken: "error.invalid",
  username_wait: "error.rate_limited",
  username_required: "error.invalid",
  friend_limit: "error.invalid",
  own_code: "error.invalid",
  not_for_teens: "error.not_for_teens",
  agreement_required: "error.agreement_required",
  password_wrong: "error.password_wrong",
  password_required: "error.password_required",
  reauth_required: "error.reauth_required",
};

/** Keys whose `{date}` slot has a whole-sentence fallback for when the
 * server sent no usable date, so a raw `{date}` never reaches the reader. */
const DATELESS_KEY: Partial<Record<Key, Key>> = {
  "error.fair_use": "error.fair_useSoon",
  "case.list.untitled": "case.list.untitledSoon",
};

/** An ISO timestamp as a short calendar date ("November 18" / "18 Kasım").
 * Null for missing or unparseable input. Intl only: no DOM, so the mobile
 * app can reuse it. */
export function formatDate(lang: Lang, iso: unknown): string | null {
  if (typeof iso !== "string" || !iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(langTag(lang), {
    month: "long",
    day: "numeric",
  }).format(d);
}

/** `t()` for a string with a `{date}` slot: falls back to its dateless
 * sibling when `iso` is not a usable date. */
export function tWithDate(lang: Lang, key: Key, iso: unknown): string {
  const date = formatDate(lang, iso);
  if (date === null) {
    const fallback = DATELESS_KEY[key];
    if (fallback) return t(lang, fallback);
  }
  return t(lang, key, { date: date ?? "" });
}

/** A server-provided wait (seconds) as a whole human phrase: minutes below
 * 90, hours beyond. Always rounds UP so "try again in 1 minute" never
 * undersells the wait. Missing or nonsense input reads as "a few minutes". */
export function formatWait(lang: Lang, seconds: unknown): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return t(lang, "wait.moment");
  }
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) {
    return minutes === 1 ? t(lang, "wait.minute") : t(lang, "wait.minutes", { n: minutes });
  }
  const hours = Math.ceil(seconds / 3600);
  return hours === 1 ? t(lang, "wait.hour") : t(lang, "wait.hours", { n: hours });
}

/**
 * Localized message for a failed POST /api/verdict. `body` is whatever the
 * response parsed to (null when it was not JSON); `status` lets a bare 429
 * from the hosting layer still read as a rate limit. Unknown codes fall back
 * to the server's English `error` text, then to the generic fallback.
 */
export function apiErrorMessage(lang: Lang, body: unknown, status?: number): string {
  const b = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const code = typeof b.code === "string" ? b.code : status === 429 ? "rate_limited" : undefined;
  const key = code !== undefined ? ERROR_KEY_BY_CODE[code] : undefined;
  if (key !== undefined && key in DATELESS_KEY) return tWithDate(lang, key, b.resetsAt);
  if (key !== undefined) return t(lang, key, { wait: formatWait(lang, b.retryAfterSec) });
  if (typeof b.error === "string" && b.error.trim()) return b.error;
  return t(lang, "errorFallback");
}

/**
 * Best-effort language of verdict TEXT from the text alone. New verdicts
 * record their language (`VerdictResult.lang`, read via `verdictLang`);
 * this heuristic covers rows stored before that and places that only have
 * a headline and crux, such as link-preview images fetched by crawlers.
 * Turkish-only letters or the Turkish party label decide it.
 */
export function contentLang(text: string): Lang {
  return /[ğıİşĞŞ]|\bTaraf [AB]\b/.test(text) ? "tr" : "en";
}
