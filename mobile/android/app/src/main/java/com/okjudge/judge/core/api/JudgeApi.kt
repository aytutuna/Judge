package com.okjudge.judge.core.api

import com.okjudge.judge.core.analytics.Delivery
import com.okjudge.judge.core.auth.AgeCheck
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.evidence.PreparedImage
import com.okjudge.judge.core.model.AgeHint
import com.okjudge.judge.core.model.AgeStatus
import com.okjudge.judge.core.model.BillingView
import com.okjudge.judge.core.model.BlockList
import com.okjudge.judge.core.model.BlockTarget
import com.okjudge.judge.core.model.CaseListResponse
import com.okjudge.judge.core.model.CodeActive
import com.okjudge.judge.core.model.EventChange
import com.okjudge.judge.core.model.FriendCasesAnswer
import com.okjudge.judge.core.model.FriendCode
import com.okjudge.judge.core.model.FriendFound
import com.okjudge.judge.core.model.FriendRequests
import com.okjudge.judge.core.model.FriendSearchAnswer
import com.okjudge.judge.core.model.FriendsHome
import com.okjudge.judge.core.model.OpenedFriendCase
import com.okjudge.judge.core.model.ProfileAnswer
import com.okjudge.judge.core.model.PushSettings
import com.okjudge.judge.core.model.ReportTarget
import com.okjudge.judge.core.model.RequestSent
import com.okjudge.judge.core.model.SentCase
import com.okjudge.judge.core.model.SentDeliveries
import com.okjudge.judge.core.model.UsernameCheck
import com.okjudge.judge.core.model.CaseRemovalResponse
import com.okjudge.judge.core.model.CaseResponse
import com.okjudge.judge.core.model.CaseView
import com.okjudge.judge.core.model.CaseWithNames
import com.okjudge.judge.core.model.ConsentResponse
import com.okjudge.judge.core.model.ConsentState
import com.okjudge.judge.core.model.ConsentStatus
import com.okjudge.judge.core.model.EmailLookup
import com.okjudge.judge.core.model.EmailMethod
import com.okjudge.judge.core.model.Rating
import com.okjudge.judge.core.model.RatingInfo
import com.okjudge.judge.core.model.ClarifyRequest
import com.okjudge.judge.core.model.PushJob
import com.okjudge.judge.core.model.InviteResponse
import com.okjudge.judge.core.model.LiveCasesResponse
import com.okjudge.judge.core.model.ClarifyResponse
import com.okjudge.judge.core.model.EvidenceUploadResponse
import com.okjudge.judge.core.model.HistoryPage
import com.okjudge.judge.core.model.ParentView
import com.okjudge.judge.core.model.MeResponse
import com.okjudge.judge.core.model.MineVerdict
import com.okjudge.judge.core.model.WrittenSides
import com.okjudge.judge.core.model.decodeWrittenSides
import com.okjudge.judge.core.model.NameMapping
import com.okjudge.judge.core.model.PurchaseSyncResponse
import com.okjudge.judge.core.model.ServerConfig
import com.okjudge.judge.core.model.SessionGrant
import com.okjudge.judge.core.model.StoredVerdict
import com.okjudge.judge.core.model.TranslateOutcome
import com.okjudge.judge.core.model.VerdictAccepted
import com.okjudge.judge.core.model.VerdictAppealResponse
import com.okjudge.judge.core.model.VerdictOutcome
import com.okjudge.judge.core.model.VerdictPoll
import com.okjudge.judge.core.model.VerdictRequest
import com.okjudge.judge.core.model.VerdictRounds
import com.okjudge.judge.core.model.VerdictSubmission
import com.okjudge.judge.core.model.WireJson
import com.okjudge.judge.core.model.decodeHistoryPage
import com.okjudge.judge.core.model.decodeMineVerdict
import com.okjudge.judge.i18n.AppLang
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.CacheControl
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.coroutines.executeAsync
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit

sealed interface ApiResult<out T> {
    data class Ok<T>(val value: T) : ApiResult<T>
    data class Err(val error: UiError) : ApiResult<Nothing>
}

/**
 * Client for /api/v1 and the Better Auth endpoints the app signs in with
 * (/api/auth). No cookies, no automatic
 * retries of the verdict POST (a retry would cost the user's rate limit and
 * a second verdict), and per-call timeouts sized to the server's real work.
 *
 * Verdicts are asked for asynchronously (`Prefer: respond-async`): the server
 * answers 202 once the text is anonymized and the app polls the verdict id
 * per [pollPolicy]. A server that answers 200 with the verdict (older ones)
 * still works; that call can legitimately take about 285 s.
 *
 * Every call carries `Authorization: Bearer` while [tokenStore] holds a
 * session; a 401 `signin_required` to such a call clears it and calls
 * [onSignedOut]. A 403 `age_blocked`, `age_unconfirmed`, `age_region` or `age_parent_pending` to any call is
 * passed to [onAgeGate]. A 403 `agreement_required` to a signed-in call waits
 * for [askAgreement] and, when the person agreed, sends the same request once
 * more. Sign-in requests also carry [deviceId] as `Device-Id`.
 *
 * Main-safe: the call, the body read and the JSON decode all run on [io], so
 * callers on Dispatchers.Main never touch the socket.
 */
class JudgeApi(
    baseUrl: String,
    client: OkHttpClient,
    private val userAgent: String,
    private val tokenStore: TokenStore = NoTokenStore,
    private val onSignedOut: () -> Unit = {},
    timeouts: Timeouts = Timeouts(),
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val pollPolicy: PollPolicy = PollPolicy(),
    private val deviceId: String? = null,
    private val onAgeGate: (code: String) -> Unit = {},
    private val askAgreement: suspend () -> Boolean = { false },
) {
    data class Timeouts(
        val verdictSec: Long = 310,
        val translateSec: Long = 90,
        val getSec: Long = 20,
        val accountSec: Long = 30,
        /** Account deletion anonymizes every verdict the account owns, which can take a while. */
        val deleteSec: Long = 90,
        val evidenceSec: Long = 120,
        /** The export decrypts and gathers everything the account holds. */
        val exportSec: Long = 90,
    )

    private val base: HttpUrl = baseUrl.trimEnd('/').toHttpUrl()

    private val verdictClient = client.newBuilder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(timeouts.verdictSec, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .callTimeout(timeouts.verdictSec, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build()

    private val translateClient = client.newBuilder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(timeouts.translateSec, TimeUnit.SECONDS)
        .callTimeout(timeouts.translateSec, TimeUnit.SECONDS)
        .build()

    /** Images are read by a vision model before the answer: allow it time, never retry an upload. */
    private val evidenceClient = client.newBuilder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .readTimeout(timeouts.evidenceSec, TimeUnit.SECONDS)
        .callTimeout(timeouts.evidenceSec, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build()

    /** Case and appeal writes: anonymizing takes a while, and a silent replay must never happen. */
    private val caseWriteClient = translateClient.newBuilder()
        .retryOnConnectionFailure(false)
        .build()

    private val getClient = client.newBuilder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(timeouts.getSec, TimeUnit.SECONDS)
        .callTimeout(timeouts.getSec, TimeUnit.SECONDS)
        .build()

    private val accountClient = client.newBuilder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(timeouts.accountSec, TimeUnit.SECONDS)
        .callTimeout(timeouts.accountSec, TimeUnit.SECONDS)
        .retryOnConnectionFailure(false)
        .build()

    private val exportClient = accountClient.newBuilder()
        .readTimeout(timeouts.exportSec, TimeUnit.SECONDS)
        .callTimeout(timeouts.exportSec, TimeUnit.SECONDS)
        .build()

    private val deleteClient = accountClient.newBuilder()
        .readTimeout(timeouts.deleteSec, TimeUnit.SECONDS)
        .callTimeout(timeouts.deleteSec, TimeUnit.SECONDS)
        .build()

    /** The whole verdict: the POST, then polling when the server accepted it as a job. */
    suspend fun submitVerdict(request: VerdictRequest): ApiResult<VerdictOutcome> =
        when (val started = startVerdict(request)) {
            is ApiResult.Err -> started
            is ApiResult.Ok -> when (val submission = started.value) {
                is VerdictSubmission.Done -> ApiResult.Ok(submission.outcome)
                is VerdictSubmission.Accepted -> awaitAccepted(submission.accepted).asApiResult()
            }
        }

    /** Polls an accepted verdict (a fresh 202 or one kept to resume) per [pollPolicy]. */
    suspend fun awaitAccepted(accepted: VerdictAccepted): PollOutcome = awaitVerdict(
        accepted = accepted,
        policy = pollPolicy,
        poll = { pollVerdict(accepted.id, accepted.ownerToken) },
        sleep = { delay(it) },
        elapsedMs = { System.nanoTime() / 1_000_000 },
    )

    /**
     * POST /api/v1/verdict asking for a 202 (RESPOND_ASYNC in lib/verdict-poll.ts).
     * Premium requests carry an [idempotencyKey]: the same key with the same
     * body replays (or joins) the verdict instead of charging again.
     */
    suspend fun startVerdict(request: VerdictRequest, idempotencyKey: String? = null): ApiResult<VerdictSubmission> =
        startVerdictBody(WireJson.json.encodeToString(VerdictRequest.serializer(), request), idempotencyKey)

    /** [startVerdict] with the body already encoded (the key belongs to these exact bytes). */
    suspend fun startVerdictBody(body: String, idempotencyKey: String? = null): ApiResult<VerdictSubmission> {
        val builder = request(url("api", "v1", "verdict")).header("Prefer", RESPOND_ASYNC)
        idempotencyKey?.let { builder.header("Idempotency-Key", it) }
        val req = builder.post(body.toRequestBody(JSON)).build()
        return execute(verdictClient, req) { status, text ->
            if (status == 202) VerdictSubmission.Accepted(WireJson.decodeAccepted(text))
            else VerdictSubmission.Done(WireJson.decodeVerdictResponse(text))
        }
    }

    /** POST /api/v1/clarify: up to two questions about facts the argument leaves out (premium). */
    suspend fun clarify(argument: String, lang: AppLang): ApiResult<ClarifyResponse> {
        val body = WireJson.json.encodeToString(ClarifyRequest.serializer(), ClarifyRequest(argument, lang.tag))
        val req = request(url("api", "v1", "clarify")).post(body.toRequestBody(JSON)).build()
        return execute(translateClient, req) { _, text -> WireJson.json.decodeFromString(ClarifyResponse.serializer(), text) }
    }

    /**
     * POST /api/v1/evidence: 1-3 prepared images as multipart parts named
     * "image". The server answers per image (by index) with a status and, for
     * readable ones, a signed token and a preview of what it read.
     */
    suspend fun uploadEvidence(images: List<PreparedImage>): ApiResult<EvidenceUploadResponse> {
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
        images.forEachIndexed { i, img ->
            form.addFormDataPart("image", "image-${i + 1}.${img.extension}", img.bytes.toRequestBody(img.mimeType.toMediaType()))
        }
        val req = request(url("api", "v1", "evidence")).post(form.build()).build()
        return execute(evidenceClient, req) { _, text -> WireJson.json.decodeFromString(EvidenceUploadResponse.serializer(), text) }
    }

    // --- Two-sided cases (lib/cases/http.ts) ------------------------------------------

    /** POST /api/v1/cases, with the owner's side when there is one; [body] is the exact JSON the [idempotencyKey] belongs to. */
    suspend fun createCase(body: String, idempotencyKey: String): ApiResult<CaseWithNames> {
        val req = request(url("api", "v1", "cases"))
            .header("Idempotency-Key", idempotencyKey)
            .post(body.toRequestBody(JSON))
            .build()
        return execute(caseWriteClient, req) { _, text -> WireJson.json.decodeFromString(CaseWithNames.serializer(), text) }
    }

    /** POST /api/v1/cases/{id}/side: the owner's side of a case that was made without one. */
    suspend fun writeSide(id: String, body: String, idempotencyKey: String): ApiResult<CaseWithNames> {
        val req = request(caseUrl(id, "side"))
            .header("Idempotency-Key", idempotencyKey)
            .post(body.toRequestBody(JSON))
            .build()
        return execute(caseWriteClient, req) { _, text -> WireJson.json.decodeFromString(CaseWithNames.serializer(), text) }
    }

    /** GET /api/v1/cases/{id}: the owner's view of a case. */
    suspend fun getCase(id: String): ApiResult<CaseView> {
        val req = request(caseUrl(id)).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(CaseResponse.serializer(), text).case }
    }

    /** GET /api/v1/cases/live: the owner's cases that still wait, with where each side stands. */
    suspend fun liveCases(): ApiResult<LiveCasesResponse> {
        val req = request(url("api", "v1", "cases", "live")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(LiveCasesResponse.serializer(), text) }
    }

    /** GET /api/v1/cases?limit=: the signed-in account's cases, newest first. */
    suspend fun listCases(limit: Int = 20): ApiResult<CaseListResponse> {
        val url = url("api", "v1", "cases").newBuilder().addQueryParameter("limit", limit.toString()).build()
        val req = request(url).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(CaseListResponse.serializer(), text) }
    }

    /**
     * POST /api/v1/cases/{id}/judge: `{"mode":"only_mine"}` judges without the other side, `{"mode":"answered"}`
     * the sides that have written (three or four sides), `{}` retries.
     */
    suspend fun judgeCase(id: String, onlyMine: Boolean, answered: Boolean = false): ApiResult<CaseView> {
        val body = when {
            answered -> buildJsonObject { put("mode", "answered") }
            onlyMine -> buildJsonObject { put("mode", "only_mine") }
            else -> JsonObject(emptyMap())
        }
        val req = request(caseUrl(id, "judge")).post(body.toString().toRequestBody(JSON)).build()
        return execute(caseWriteClient, req) { _, text -> WireJson.json.decodeFromString(CaseResponse.serializer(), text).case }
    }

    /** POST /api/v1/cases/{id}/invite: a new link for the whole case; the old one stops working. */
    suspend fun resetInvite(id: String): ApiResult<InviteResponse> {
        val req = request(caseUrl(id, "invite")).post(EMPTY).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(InviteResponse.serializer(), text) }
    }

    /** POST /api/v1/cases/{id}/removal: the owner's side is blanked and every link closes. */
    suspend fun removeCase(id: String): ApiResult<CaseRemovalResponse> {
        val body = buildJsonObject { put("confirm", "remove") }.toString()
        val req = request(caseUrl(id, "removal")).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(CaseRemovalResponse.serializer(), text) }
    }

    /**
     * PATCH /api/v1/cases/{id}/display: the owner's name on the share pages
     * ([setName]: [displayName], null resets it to the label) and/or the names switch.
     */
    suspend fun patchCaseDisplay(id: String, setName: Boolean, displayName: String?, namesVisible: Boolean?): ApiResult<CaseView> {
        val body = buildJsonObject {
            if (setName) put("displayName", displayName)
            if (namesVisible != null) put("namesVisible", namesVisible)
        }.toString()
        val req = request(caseUrl(id, "display")).patch(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(CaseResponse.serializer(), text).case }
    }

    /** POST /api/v1/cases/{id}/appeals: added context, re-judged (202 with the case). */
    suspend fun appeal(id: String, body: String, idempotencyKey: String): ApiResult<CaseWithNames> {
        val req = request(caseUrl(id, "appeals"))
            .header("Idempotency-Key", idempotencyKey)
            .post(body.toRequestBody(JSON))
            .build()
        return execute(caseWriteClient, req) { _, text -> WireJson.json.decodeFromString(CaseWithNames.serializer(), text) }
    }

    // --- An invite link: the other side's answer (lib/cases/http.ts, respond*) -----------

    private fun respondUrl(token: String, action: String? = null): HttpUrl =
        base.newBuilder().addPathSegments("api/v1/respond").addPathSegment(token).apply { action?.let { addPathSegment(it) } }.build()

    /** GET /api/v1/respond/{token}: what the invite shows. Signed out or in, it takes no seat. */
    suspend fun respondView(token: String): ApiResult<CaseView> {
        val req = request(respondUrl(token)).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(CaseResponse.serializer(), text).case }
    }

    /** POST /api/v1/respond/{token}/open: the signed-in person takes the next open side. */
    suspend fun respondOpen(token: String): ApiResult<CaseView> {
        val req = request(respondUrl(token, "open")).post(EMPTY).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(CaseResponse.serializer(), text).case }
    }

    /** POST /api/v1/respond/{token}: their side. [body] is the exact JSON [idempotencyKey] belongs to. */
    suspend fun respondSubmit(token: String, body: String, idempotencyKey: String): ApiResult<CaseWithNames> {
        val req = request(respondUrl(token))
            .header("Idempotency-Key", idempotencyKey)
            .post(body.toRequestBody(JSON))
            .build()
        return execute(caseWriteClient, req) { _, text -> WireJson.json.decodeFromString(CaseWithNames.serializer(), text) }
    }

    /** POST /api/v1/respond/{token}/typing: a heartbeat the owner sees as "typing". */
    suspend fun respondTyping(token: String): ApiResult<Unit> {
        val req = request(respondUrl(token, "typing")).post(EMPTY).build()
        return execute(accountClient, req) { _, _ -> }
    }

    /** POST /api/v1/respond/{token}/evidence: screenshots for their side. */
    suspend fun uploadRespondEvidence(token: String, images: List<PreparedImage>): ApiResult<EvidenceUploadResponse> {
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
        images.forEachIndexed { i, img ->
            form.addFormDataPart("image", "image-${i + 1}.${img.extension}", img.bytes.toRequestBody(img.mimeType.toMediaType()))
        }
        val req = request(respondUrl(token, "evidence")).post(form.build()).build()
        return execute(evidenceClient, req) { _, text -> WireJson.json.decodeFromString(EvidenceUploadResponse.serializer(), text) }
    }

    /** POST /api/v1/respond/{token}/appeals: added context from the answering side. */
    suspend fun respondAppeal(token: String, body: String, idempotencyKey: String): ApiResult<CaseWithNames> {
        val req = request(respondUrl(token, "appeals"))
            .header("Idempotency-Key", idempotencyKey)
            .post(body.toRequestBody(JSON))
            .build()
        return execute(caseWriteClient, req) { _, text -> WireJson.json.decodeFromString(CaseWithNames.serializer(), text) }
    }

    /** PATCH /api/v1/respond/{token}/display: the answering side's name on the share pages ([displayName] null resets it). */
    suspend fun respondDisplay(token: String, displayName: String?): ApiResult<CaseView> {
        val body = buildJsonObject { put("displayName", displayName) }.toString()
        val req = request(respondUrl(token, "display")).patch(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(CaseResponse.serializer(), text).case }
    }

    /** POST /api/v1/respond/{token}/removal: the answering side is blanked. */
    suspend fun respondRemoval(token: String): ApiResult<CaseRemovalResponse> {
        val body = buildJsonObject { put("confirm", "remove") }.toString()
        val req = request(respondUrl(token, "removal")).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(CaseRemovalResponse.serializer(), text) }
    }

    /** GET /api/v1/me/history: the account's verdicts and cases, newest first, a page at a time. */
    suspend fun history(limit: Int = 20, cursor: String? = null): ApiResult<HistoryPage> {
        val url = url("api", "v1", "me", "history").newBuilder()
            .addQueryParameter("limit", limit.toString())
            .apply { cursor?.let { addQueryParameter("cursor", it) } }
            .build()
        val req = request(url).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> decodeHistoryPage(text) }
    }

    /** POST /api/v1/verdicts/{id}/removal: the writer's text and names are erased and the share link closes. */
    suspend fun removeVerdict(id: String): ApiResult<Unit> {
        val body = buildJsonObject { put("confirm", "remove") }.toString()
        val req = request(verdictUrl(id, "removal")).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, _ -> }
    }

    /** POST /api/v1/respond/{token}/removal: the answering side of a case, for the account it is linked to. */
    suspend fun removeAnsweredCase(token: String): ApiResult<Unit> {
        val body = buildJsonObject { put("confirm", "remove") }.toString()
        val url = base.newBuilder().addPathSegments("api/v1/respond").addPathSegment(token).addPathSegment("removal").build()
        val req = request(url).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, _ -> }
    }

    /** GET /api/v1/verdicts/{id}/mine: the writer's verdict with their names, to keep it on the phone. */
    suspend fun mineVerdict(id: String): ApiResult<MineVerdict> {
        val req = request(verdictUrl(id, "mine")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> decodeMineVerdict(text) }
    }

    /** GET /api/v1/verdicts/{id}/mine: the viewer's own text and, on a two-sided verdict, the other sides. */
    suspend fun writtenSides(id: String): ApiResult<WrittenSides> {
        val req = request(verdictUrl(id, "mine")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> decodeWrittenSides(text) }
    }

    /**
     * GET /api/v1/verdicts/{id}/mine: the writer's own name map, for a
     * premium retry that joined a verdict already judging (its 202 has none).
     */
    suspend fun mineNameMap(id: String): ApiResult<List<NameMapping>> {
        val url = base.newBuilder().addPathSegments("api/v1/verdicts").addPathSegment(id).addPathSegment("mine").build()
        val req = request(url).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text ->
            WireJson.decodeNameMap((WireJson.json.parseToJsonElement(text) as? JsonObject)?.get("nameMap")?.toString())
        }
    }

    /**
     * GET /api/v1/verdicts/{id} read for its rounds of added context and, for
     * the signed-in writer, whether another may be added (`owner.appeal`).
     */
    suspend fun verdictRounds(id: String): ApiResult<VerdictRounds> {
        val req = request(verdictUrl(id)).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.decodeRounds(text) }
    }

    /** POST /api/v1/verdicts/{id}/appeals: the writer adds context (202 with the round to poll). */
    suspend fun appealVerdict(id: String, body: String, idempotencyKey: String): ApiResult<VerdictAppealResponse> {
        val req = request(verdictUrl(id, "appeals"))
            .header("Idempotency-Key", idempotencyKey)
            .post(body.toRequestBody(JSON))
            .build()
        return execute(caseWriteClient, req) { _, text -> WireJson.json.decodeFromString(VerdictAppealResponse.serializer(), text) }
    }

    private fun caseUrl(id: String, action: String? = null): HttpUrl =
        base.newBuilder().addPathSegments("api/v1/cases").addPathSegment(id).apply { action?.let { addPathSegment(it) } }.build()

    private fun verdictUrl(id: String, action: String? = null): HttpUrl =
        base.newBuilder().addPathSegments("api/v1/verdicts").addPathSegment(id).apply { action?.let { addPathSegment(it) } }.build()

    /** One poll of an async verdict; [ownerToken] lets a ready answer carry the writer's state. */
    suspend fun pollVerdict(id: String, ownerToken: String?): ApiResult<VerdictPoll> {
        val url = base.newBuilder().addPathSegments("api/v1/verdicts").addPathSegment(id).build()
        val req = request(url).cacheControl(CacheControl.FORCE_NETWORK)
        ownerToken?.let { req.header("X-Owner-Token", it) }
        return execute(getClient, req.get().build()) { _, text -> WireJson.decodePoll(text) }
    }

    suspend fun translate(id: String, lang: AppLang): ApiResult<TranslateOutcome> {
        val url = base.newBuilder()
            .addPathSegments("api/v1/verdicts")
            .addPathSegment(id)
            .addPathSegment("translate")
            .addQueryParameter("lang", lang.tag)
            .build()
        val req = request(url).post(EMPTY).build()
        return execute(translateClient, req) { _, text -> WireJson.decodeTranslateResponse(text) }
    }

    suspend fun getVerdict(id: String): ApiResult<StoredVerdict> {
        val url = base.newBuilder().addPathSegments("api/v1/verdicts").addPathSegment(id).build()
        return execute(getClient, request(url).get().build()) { _, text -> WireJson.decodeStoredVerdict(text) }
    }

    /** GET /api/v1/me/consent. */
    suspend fun consent(): ApiResult<ConsentStatus> {
        val req = request(url("api", "v1", "me", "consent")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> decodeConsent(text) }
    }

    /** POST /api/v1/me/consent: the choice, where it was made, the wording key of the text shown and its language. */
    suspend fun setConsent(on: Boolean, source: String, wordingKey: String, lang: AppLang): ApiResult<ConsentStatus> {
        val body = buildJsonObject {
            put("choice", if (on) "on" else "off")
            put("source", source)
            put("wordingKey", wordingKey)
            put("lang", lang.tag)
            put("platform", "android")
        }.toString()
        val req = request(url("api", "v1", "me", "consent")).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> decodeConsent(text) }
    }

    /** The signed-in viewer's rating and whether they may rate, from GET /api/v1/verdicts/{id} (absent when signed out). */
    suspend fun rating(id: String): ApiResult<RatingInfo> {
        val req = request(verdictUrl(id)).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text ->
            val body = WireJson.json.parseToJsonElement(text) as? JsonObject
            RatingInfo(
                Rating.fromWire((body?.get("rating") as? JsonPrimitive)?.contentOrNull),
                (body?.get("canRate") as? JsonPrimitive)?.booleanOrNull == true,
            )
        }
    }

    /** PUT /api/v1/verdicts/{id}/rating; null clears it. */
    suspend fun setRating(id: String, rating: Rating?): ApiResult<Unit> {
        val body = buildJsonObject { put("rating", rating?.wire) }.toString()
        val req = request(verdictUrl(id, "rating")).put(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, _ -> }
    }

    private fun decodeConsent(text: String): ConsentStatus {
        val wire = WireJson.json.decodeFromString(ConsentResponse.serializer(), text)
        val state = ConsentState.fromWire(wire.state) ?: throw SerializationException("unknown consent state")
        return ConsentStatus(state, wire.ask, wire.sensitiveAgreed)
    }

    /** GET /api/v1/config: which sign-in methods the server offers. */
    suspend fun config(): ApiResult<ServerConfig> {
        val req = request(url("api", "v1", "config")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(ServerConfig.serializer(), text) }
    }

    /** GET /api/v1/me: the signed-in account and its entitlement (nulls without a session). */
    suspend fun me(): ApiResult<MeResponse> {
        val req = request(url("api", "v1", "me")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(MeResponse.serializer(), text) }
    }

    /** POST /api/v1/me/purchases/sync: the server asks RevenueCat for the account's plans and answers with its balance. */
    suspend fun syncPurchases(): ApiResult<PurchaseSyncResponse> {
        val req = request(url("api", "v1", "me", "purchases", "sync")).post(EMPTY).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(PurchaseSyncResponse.serializer(), text) }
    }

    /** POST /api/v1/me/age with the store's answer ([under13] only with `adult = false`). */
    suspend fun reportAge(adult: Boolean, under13: Boolean = false): ApiResult<AgeStatus> = postAge(
        buildJsonObject {
            put("adult", adult)
            put("source", "platform")
            if (under13) put("under13", true)
        },
    )

    /**
     * POST /api/v1/me/age with the date of birth, `YYYY-MM-DD`, accepted once. [country] and [quebec]
     * only for the questions the date calls for; [storeCountry] whenever the store says it.
     */
    suspend fun submitDob(dob: String, storeCountry: String? = null, country: String? = null, quebec: Boolean? = null): ApiResult<AgeStatus> =
        postAge(
            buildJsonObject {
                put("dob", dob)
                storeCountry?.let { put("storeCountry", it) }
                country?.let { put("country", it) }
                quebec?.let { put("quebec", it) }
            },
        )

    /** POST /api/v1/me/age with only the store's country; it can add the parent step or the Brazil refusal, never lift one. */
    suspend fun reportStoreCountry(storeCountry: String): ApiResult<AgeStatus> =
        postAge(buildJsonObject { put("storeCountry", storeCountry) })

    /** GET /api/v1/me/age: the guess from the request's IP for the date step's questions. */
    suspend fun ageHint(): ApiResult<AgeHint> {
        val req = request(url("api", "v1", "me", "age")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(AgeHint.serializer(), text) }
    }

    /** GET /api/v1/me/parent. */
    suspend fun parent(): ApiResult<ParentView> {
        val req = request(url("api", "v1", "me", "parent")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(ParentView.serializer(), text) }
    }

    /** POST /api/v1/me/parent: gives the parent's address, changes it, or (the same address) sends the link again. The mail is written in [lang]. */
    suspend fun sendParent(email: String, lang: AppLang): ApiResult<ParentView> {
        val body = buildJsonObject { put("email", email) }.toString()
        val req = request(parentUrl(lang)).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(ParentView.serializer(), text) }
    }

    /** POST /api/v1/me/parent/resend: the link to the current address again. */
    suspend fun resendParent(lang: AppLang): ApiResult<ParentView> {
        val req = request(parentUrl(lang, "resend")).post("{}".toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> WireJson.json.decodeFromString(ParentView.serializer(), text) }
    }

    private fun parentUrl(lang: AppLang, vararg more: String): HttpUrl =
        url("api", "v1", "me", "parent", *more).newBuilder().addQueryParameter("lang", lang.tag).build()

    private suspend fun postAge(body: JsonObject): ApiResult<AgeStatus> {
        val req = request(url("api", "v1", "me", "age")).post(body.toString().toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text ->
            // The age object itself, or wrapped as on /me.
            val obj = WireJson.json.parseToJsonElement(text) as? JsonObject ?: throw SerializationException("not an object")
            WireJson.json.decodeFromJsonElement(AgeStatus.serializer(), obj["age"] as? JsonObject ?: obj)
        }
    }

    /** POST /api/auth/sign-in/social with a Google ID token obtained on the device. */
    suspend fun signInWithGoogle(idToken: String): ApiResult<SessionGrant> = postAuth(
        url("api", "auth", "sign-in", "social"),
        buildJsonObject {
            put("provider", "google")
            put("idToken", buildJsonObject { put("token", idToken) })
        },
        signIn = true,
    ) { _, text -> decodeGrant(text) }

    /** The page that starts Apple's web sign-in in the browser; [challenge] is the S256 challenge of the app's verifier. */
    fun appleStartUrl(challenge: String): String =
        url("api", "v1", "auth", "apple", "android", "start").newBuilder().addQueryParameter("challenge", challenge).build().toString()

    /** POST /api/v1/auth/apple/android/exchange: trades the return link's one-time code, with the verifier it was bound to, for a session. */
    suspend fun exchangeApple(code: String, verifier: String): ApiResult<SessionGrant> = postAuth(
        url("api", "v1", "auth", "apple", "android", "exchange"),
        buildJsonObject {
            put("code", code)
            put("verifier", verifier)
        },
        signIn = true,
    ) { _, text -> decodeGrant(text) }

    /** POST /api/v1/auth/lookup: which sign-in an address takes (404 when the server has no passwords). */
    suspend fun lookupEmail(email: String): ApiResult<EmailMethod> = postAuth(
        url("api", "v1", "auth", "lookup"),
        buildJsonObject { put("email", email) },
    ) { _, text -> WireJson.json.decodeFromString(EmailLookup.serializer(), text).method }

    /** POST /api/auth/email-otp/send-verification-otp: emails a sign-in code in [lang]. */
    suspend fun sendSignInCode(email: String, lang: AppLang): ApiResult<Unit> {
        val url = url("api", "auth", "email-otp", "send-verification-otp").newBuilder()
            .addQueryParameter("lang", lang.tag)
            .build()
        return postAuth(url, buildJsonObject {
            put("email", email)
            put("type", "sign-in")
        }, signIn = true) { _, _ -> }
    }

    /** POST /api/auth/sign-in/email-otp: trades the emailed code for a session. */
    suspend fun signInWithCode(email: String, otp: String): ApiResult<SessionGrant> = postAuth(
        url("api", "auth", "sign-in", "email-otp"),
        buildJsonObject {
            put("email", email)
            put("otp", otp)
        },
        signIn = true,
    ) { _, text -> decodeGrant(text) }

    /** POST /api/auth/sign-in/email: a session for an address and its password. */
    suspend fun signInWithPassword(email: String, password: String): ApiResult<SessionGrant> = postAuth(
        url("api", "auth", "sign-in", "email"),
        buildJsonObject {
            put("email", email)
            put("password", password)
        },
        signIn = true,
    ) { _, text -> decodeGrant(text) }

    /** POST /api/v1/auth/dev-login: a session on a local server that allows it (debug builds only). */
    suspend fun devLogin(): ApiResult<SessionGrant> = postAuth(
        url("api", "v1", "auth", "dev-login"),
        buildJsonObject {},
        signIn = true,
    ) { _, text -> decodeGrant(text) }

    /**
     * POST /api/v1/me/password: sets the password, or replaces it ([current] unless the sign-in is fresh).
     * The server writes the "password changed" email in `lang`; OkHttp sends no Accept-Language.
     */
    suspend fun setPassword(password: String, current: String?, lang: AppLang): ApiResult<Unit> {
        val body = buildJsonObject {
            put("password", password)
            if (current != null) put("current", current)
        }.toString()
        val url = url("api", "v1", "me", "password").newBuilder().addQueryParameter("lang", lang.tag).build()
        val req = request(url).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, _ -> }
    }

    /** DELETE /api/v1/me/push/device: this phone stops getting pushes for the account. */
    suspend fun removePushDevice(): ApiResult<Unit> {
        val req = pushDeviceRequest("DELETE") ?: return ApiResult.Ok(Unit)
        return execute(getClient, req) { _, _ -> }
    }

    /** POST /api/v1/me/push/seen: the app was opened, the badge count starts again. */
    suspend fun markPushSeen(): ApiResult<Unit> {
        val req = request(url("api", "v1", "me", "push", "seen")).post(JsonObject(emptyMap()).toString().toRequestBody(JSON)).build()
        return execute(getClient, req) { _, _ -> }
    }

    private suspend fun <T> read(url: HttpUrl, decode: (String) -> T): ApiResult<T> {
        val req = request(url).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> decode(text) }
    }

    private suspend fun <T> write(method: String, url: HttpUrl, body: JsonObject = JsonObject(emptyMap()), decode: (String) -> T): ApiResult<T> {
        val req = request(url).method(method, body.toString().toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, text -> decode(text) }
    }

    private fun <T> kind(serializer: KSerializer<T>): (String) -> T =
        { WireJson.json.decodeFromString(serializer, it) }

    private val ignore: (String) -> Unit = {}

    /** GET /api/v1/friends: the profile (null until joined), the friends and the badge counts. [lang] is stored as the language of friend emails. */
    suspend fun friends(lang: AppLang): ApiResult<FriendsHome> =
        read(url("api", "v1", "friends").newBuilder().addQueryParameter("lang", lang.tag).build(), kind(FriendsHome.serializer()))

    /** PUT /api/v1/friends/profile: join with a username, or change it or the display name (an empty name clears it). */
    suspend fun saveFriendProfile(username: String?, displayName: String?, lang: AppLang): ApiResult<ProfileAnswer> {
        val body = buildJsonObject {
            if (username != null) put("username", username)
            if (displayName != null) put("displayName", displayName)
        }
        val url = url("api", "v1", "friends", "profile").newBuilder().addQueryParameter("lang", lang.tag).build()
        return write("PUT", url, body, kind(ProfileAnswer.serializer()))
    }

    /** DELETE /api/v1/friends/profile. */
    suspend fun leaveFriends(): ApiResult<Unit> = write("DELETE", url("api", "v1", "friends", "profile"), decode = ignore)

    /** GET /api/v1/friends/username?name=: whether a username is free. */
    suspend fun usernameFree(name: String): ApiResult<UsernameCheck> =
        read(url("api", "v1", "friends", "username").newBuilder().addQueryParameter("name", name).build(), kind(UsernameCheck.serializer()))

    /** GET /api/v1/friends/search?q=: an exact username, at most one result. */
    suspend fun findFriend(q: String): ApiResult<FriendSearchAnswer> =
        read(url("api", "v1", "friends", "search").newBuilder().addQueryParameter("q", q).build(), kind(FriendSearchAnswer.serializer()))

    /** GET /api/v1/friends/code: whether a code is on. */
    suspend fun friendCodeActive(): ApiResult<CodeActive> = read(url("api", "v1", "friends", "code"), kind(CodeActive.serializer()))

    /** POST /api/v1/friends/code: a new friend code, and with it the old one stops working. */
    suspend fun makeFriendCode(): ApiResult<FriendCode> =
        write("POST", url("api", "v1", "friends", "code"), decode = kind(FriendCode.serializer()))

    /** POST /api/v1/friends/code/lookup: whose code this is. */
    suspend fun lookupFriendCode(code: String): ApiResult<FriendFound> =
        write("POST", url("api", "v1", "friends", "code", "lookup"), buildJsonObject { put("code", code) }, kind(FriendFound.serializer()))

    /** GET /api/v1/friends/requests. */
    suspend fun friendRequests(): ApiResult<FriendRequests> = read(url("api", "v1", "friends", "requests"), kind(FriendRequests.serializer()))

    /** POST /api/v1/friends/requests with a username or a friend code. */
    suspend fun sendFriendRequest(username: String? = null, code: String? = null): ApiResult<RequestSent> {
        val body = buildJsonObject {
            if (username != null) put("username", username)
            if (code != null) put("code", code)
        }
        return write("POST", url("api", "v1", "friends", "requests"), body, kind(RequestSent.serializer()))
    }

    /** POST /api/v1/friends/requests/{id}/accept. */
    suspend fun acceptFriendRequest(id: String): ApiResult<Unit> = write("POST", url("api", "v1", "friends", "requests", id, "accept"), decode = ignore)

    /** POST /api/v1/friends/requests/{id}/decline: the sender is not told. */
    suspend fun declineFriendRequest(id: String): ApiResult<Unit> = write("POST", url("api", "v1", "friends", "requests", id, "decline"), decode = ignore)

    /** DELETE /api/v1/friends/requests/{id}: takes back a request this account sent. */
    suspend fun cancelFriendRequest(id: String): ApiResult<Unit> = write("DELETE", url("api", "v1", "friends", "requests", id), decode = ignore)

    /** DELETE /api/v1/friends/{friendId}. */
    suspend fun removeFriend(friendshipId: String): ApiResult<Unit> = write("DELETE", url("api", "v1", "friends", friendshipId), decode = ignore)

    /** GET /api/v1/friends/cases: cases friends sent. */
    suspend fun friendCases(): ApiResult<FriendCasesAnswer> = read(url("api", "v1", "friends", "cases"), kind(FriendCasesAnswer.serializer()))

    /** POST /api/v1/friends/cases/{deliveryId}/open: the invite token to open on the normal invite screen. */
    suspend fun openFriendCase(deliveryId: String): ApiResult<OpenedFriendCase> =
        write("POST", url("api", "v1", "friends", "cases", deliveryId, "open"), decode = kind(OpenedFriendCase.serializer()))

    /** POST /api/v1/friends/cases/{deliveryId}/decline. */
    suspend fun declineFriendCase(deliveryId: String): ApiResult<Unit> =
        write("POST", url("api", "v1", "friends", "cases", deliveryId, "decline"), decode = ignore)

    /** POST /api/v1/friends/cases/{caseId}/send. */
    suspend fun sendCaseToFriend(caseId: String, friendshipId: String): ApiResult<SentCase> =
        write("POST", url("api", "v1", "friends", "cases", caseId, "send"), buildJsonObject { put("friend", friendshipId) }, kind(SentCase.serializer()))

    /** GET /api/v1/friends/cases/{caseId}/send: who this case was already sent to. */
    suspend fun sentToFriends(caseId: String): ApiResult<SentDeliveries> =
        read(url("api", "v1", "friends", "cases", caseId, "send"), kind(SentDeliveries.serializer()))

    /** DELETE /api/v1/friends/cases/{caseId}/send/{deliveryId}. */
    suspend fun withdrawFromFriend(caseId: String, deliveryId: String): ApiResult<Unit> =
        write("DELETE", url("api", "v1", "friends", "cases", caseId, "send", deliveryId), decode = ignore)

    /** POST /api/v1/reports. */
    suspend fun report(target: ReportTarget, reason: String, note: String?): ApiResult<Unit> {
        val body = buildJsonObject {
            put("target", target.json())
            put("reason", reason)
            if (!note.isNullOrBlank()) put("note", note)
        }
        return write("POST", url("api", "v1", "reports"), body, ignore)
    }

    /** POST /api/v1/blocks. */
    suspend fun block(target: BlockTarget): ApiResult<Unit> = write("POST", url("api", "v1", "blocks"), target.json(), ignore)

    /** GET /api/v1/blocks. */
    suspend fun blocks(): ApiResult<BlockList> = read(url("api", "v1", "blocks"), kind(BlockList.serializer()))

    /** DELETE /api/v1/blocks/{id}. */
    suspend fun unblock(id: String): ApiResult<Unit> = write("DELETE", url("api", "v1", "blocks", id), decode = ignore)

    /** GET /api/v1/me/push: the email and push switch of every event, and the badge. */
    suspend fun pushSettings(): ApiResult<PushSettings> = read(url("api", "v1", "me", "push"), kind(PushSettings.serializer()))

    /** PATCH /api/v1/me/push: [events] maps an event name to the channels to send. */
    suspend fun changePushSettings(events: Map<String, EventChange>? = null, badge: Boolean? = null): ApiResult<PushSettings> {
        val body = buildJsonObject {
            if (events != null) {
                put("events", buildJsonObject {
                    events.forEach { (name, channels) ->
                        put(name, buildJsonObject {
                            channels.push?.let { put("push", it) }
                            channels.email?.let { put("email", it) }
                        })
                    }
                })
            }
            if (badge != null) put("badge", badge)
        }
        return write("PATCH", url("api", "v1", "me", "push"), body, kind(PushSettings.serializer()))
    }

    /** GET /api/v1/me/billing. */
    suspend fun billing(): ApiResult<BillingView> = read(url("api", "v1", "me", "billing"), kind(BillingView.serializer()))

    /** GET /api/v1/me/jobs/{privateId}: the verdict a one-sided push opens. */
    suspend fun pushJob(privateId: String): ApiResult<PushJob> {
        val req = request(url("api", "v1", "me", "jobs", privateId)).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(getClient, req) { _, text -> WireJson.json.decodeFromString(PushJob.serializer(), text) }
    }

    // TODO: call this with the FCM token once Firebase is added to the app.
    /** PUT /api/v1/me/push/device with the push token, naming this phone by its Device-Id. */
    suspend fun registerPushDevice(token: String, appVersion: String, locale: String): ApiResult<Unit> {
        val body = buildJsonObject {
            put("platform", "android")
            put("token", token)
            put("appVersion", appVersion)
            put("locale", locale)
        }.toString()
        val req = pushDeviceRequest("PUT", body) ?: return ApiResult.Ok(Unit)
        return execute(getClient, req) { _, _ -> }
    }

    private fun pushDeviceRequest(method: String, body: String = "{}"): Request? {
        val id = deviceId ?: return null
        return request(url("api", "v1", "me", "push", "device")).header("Device-Id", id).method(method, body.toRequestBody(JSON)).build()
    }

    /** POST /api/auth/sign-out: ends the session on the server. */
    suspend fun signOut(): ApiResult<Unit> = postAuth(url("api", "auth", "sign-out"), JsonObject(emptyMap())) { _, _ -> }

    /** POST /api/v1/me/agreement: the private details notice was ticked, in [lang]. */
    suspend fun agree(lang: AppLang): ApiResult<Unit> {
        val body = buildJsonObject {
            put("lang", lang.tag)
            put("platform", "android")
        }.toString()
        val req = request(url("api", "v1", "me", "agreement")).post(body.toRequestBody(JSON)).build()
        return execute(accountClient, req) { _, _ -> }
    }

    /** GET /api/v1/me/export: everything held about the account, as the JSON text of the file to save. */
    suspend fun exportData(): ApiResult<String> {
        val req = request(url("api", "v1", "me", "export")).cacheControl(CacheControl.FORCE_NETWORK).get().build()
        return execute(exportClient, req) { _, text -> text }
    }

    /**
     * DELETE /api/v1/me: deletes the account (the server keeps verdict rows, anonymized). Judge-Reauth
     * tells the server this build can ask for a password; [password] goes along for an account that has one.
     */
    suspend fun deleteAccount(password: String? = null): ApiResult<Unit> {
        val body = buildJsonObject {
            put("confirm", "delete")
            if (password != null) put("password", password)
        }.toString()
        val req = request(url("api", "v1", "me")).header("Judge-Reauth", "1").delete(body.toRequestBody(JSON)).build()
        return execute(deleteClient, req) { _, _ -> }
    }

    /**
     * POST /api/v1/events with a ready `{ context, events }` body. Its own
     * call, not [execute]: a dead token here is left for the account's calls
     * to notice instead of signing out from a background flush.
     */
    suspend fun sendEvents(body: String): Delivery {
        val req = request(url("api", "v1", "events")).post(body.toByteArray().toRequestBody(EVENTS_JSON)).build()
        val status = try {
            withContext(io) { getClient.newCall(req).executeAsync().use { it.code } }
        } catch (e: CancellationException) {
            throw e
        } catch (_: IOException) {
            return Delivery.FAILED
        }
        return when (status) {
            in 200..299 -> Delivery.SENT
            400, 413 -> Delivery.REJECTED
            else -> Delivery.FAILED
        }
    }

    /** [signIn]: the server notes the device an account signs in from. */
    private suspend fun <T> postAuth(
        url: HttpUrl,
        body: JsonObject,
        signIn: Boolean = false,
        decode: (status: Int, body: String) -> T,
    ): ApiResult<T> {
        val builder = request(url)
        if (signIn && deviceId != null) builder.header("Device-Id", deviceId).header("Device-Platform", "android")
        return execute(accountClient, builder.post(body.toString().toRequestBody(JSON)).build(), decode)
    }

    private fun decodeGrant(text: String): SessionGrant {
        val grant = WireJson.json.decodeFromString(SessionGrant.serializer(), text)
        if (grant.token.isBlank()) throw SerializationException("empty token")
        return grant
    }

    private fun url(vararg segments: String): HttpUrl =
        base.newBuilder().apply { segments.forEach { addPathSegment(it) } }.build()

    private fun request(url: HttpUrl): Request.Builder {
        val builder = Request.Builder()
            .url(url)
            .header("Accept", "application/json")
            .header("User-Agent", userAgent)
            // Without this the server leaves out cases with more than two sides.
            .header("Judge-Sides", SIDES_SUPPORTED.toString())
            // Without this the server sends "survived" for an objection that only trimmed a phrase.
            .header("Judge-Trial", "minor")
        tokenStore.get()?.let { builder.header("Authorization", "Bearer $it") }
        return builder
    }

    private suspend fun <T> execute(client: OkHttpClient, request: Request, decode: (status: Int, body: String) -> T): ApiResult<T> {
        val sentAuth = request.header("Authorization")
        var result = attempt(client, request, decode)
        if (sentAuth != null && agreementMissing(result) && askAgreement()) result = attempt(client, request, decode)
        // Sign-out runs back on the caller's dispatcher: it may touch UI state.
        val error = (result as? ApiResult.Err)?.error as? UiError.Api
        // Only the session this request used ends (not one from a sign-in since).
        val stillCurrent = sentAuth != null && tokenStore.get()?.let { "Bearer $it" } == sentAuth
        if (stillCurrent && error?.status == 401 && error.code == "signin_required") {
            tokenStore.clear()
            onSignedOut()
        }
        val ageCode = error?.takeIf { it.status == 403 }?.code?.takeIf { it in AgeCheck.REFUSALS }
        if (stillCurrent && ageCode != null) onAgeGate(ageCode)
        return result
    }

    private suspend fun <T> attempt(client: OkHttpClient, request: Request, decode: (status: Int, body: String) -> T): ApiResult<T> =
        try {
            withContext(io) { exchange(client, request, decode) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            currentCoroutineContext().ensureActive()
            ApiResult.Err(transportError(e))
        }

    private fun agreementMissing(result: ApiResult<*>): Boolean =
        (result as? ApiResult.Err)?.error.let { it is UiError.Api && it.status == 403 && it.code == AGREEMENT_REQUIRED }

    /** Runs on [io]: executes the call, reads the body and decodes it. */
    private suspend fun <T> exchange(client: OkHttpClient, request: Request, decode: (status: Int, body: String) -> T): ApiResult<T> =
            client.newCall(request).executeAsync().use { response ->
                val text = response.body.string()
                if (response.isSuccessful) {
                    try {
                        ApiResult.Ok(decode(response.code, text))
                    } catch (_: SerializationException) {
                        ApiResult.Err(UiError.Unknown)
                    } catch (_: IllegalArgumentException) {
                        ApiResult.Err(UiError.Unknown)
                    }
                } else {
                    ApiResult.Err(errorFor(response.code, text, response.header("Retry-After")))
                }
            }

    companion object {
        /** The `Prefer` token that asks for a 202 instead of waiting (RFC 7240). */
        const val RESPOND_ASYNC = "respond-async"

        /** The most sides of a case this build can show (SIDES_HEADER on the web). */
        const val SIDES_SUPPORTED = 4

        const val AGREEMENT_REQUIRED = "agreement_required"

        private val JSON = "application/json; charset=utf-8".toMediaType()
        private val EVENTS_JSON = "application/json".toMediaType()
        private val EMPTY: RequestBody = ByteArray(0).toRequestBody(null)

        /** HTTP failure -> UiError (see the error table in the design doc, 4.5). */
        fun errorFor(status: Int, body: String?, retryAfterHeader: String?): UiError {
            if (status == 524 || status == 504) return UiError.Timeout
            val header = retryAfterHeader?.trim()?.toDoubleOrNull()?.takeIf { it > 0 }
            val parsed = WireJson.decodeErrorBody(body)
            if (parsed != null) {
                return UiError.Api(
                    code = AgeCheck.errorCode(status, parsed.code, parsed.error) ?: parsed.code,
                    status = status,
                    retryAfterSec = parsed.retryAfterSec ?: header,
                    resetsAt = parsed.resetsAt,
                    serverText = parsed.error,
                )
            }
            return when {
                status >= 500 -> UiError.Api(code = "unavailable", status = status)
                else -> UiError.Api(code = null, status = status, retryAfterSec = header)
            }
        }

        fun transportError(e: IOException): UiError = when (e) {
            is InterruptedIOException -> UiError.Timeout
            else -> UiError.Offline
        }
    }
}
