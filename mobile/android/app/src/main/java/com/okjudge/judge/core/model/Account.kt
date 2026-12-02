package com.okjudge.judge.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** Sign-in methods the deployment offers right now (AuthProviders in lib/account-types.ts). */
@Serializable
data class SignInProviders(
    val apple: Boolean = false,
    /** Apple through the web flow in a browser tab (the app's only Apple route); absent on older servers. */
    val appleWeb: Boolean = false,
    val google: Boolean = false,
    /** Email sign-in is configured (the codes: see [emailCode]). */
    val email: Boolean = false,
    /** Email one-time code: the app's email flow. */
    val emailCode: Boolean = false,
    /** Email and password, on top of the code that makes the account. */
    val password: Boolean = false,
    val dev: Boolean = false,
)

@Serializable
data class PricingPack(val id: String = "", val credits: Int = 0, val priceUsd: Double = 0.0)

@Serializable
data class PricingPlan(val id: String = "", val priceUsd: Double = 0.0, val fairUseCap: Int = 0, val periodDays: Int = 30)

/** Prices (PricingInfo); the defaults are lib/pricing.ts, used until /config answers. */
@Serializable
data class PricingInfo(
    val currency: String = "USD",
    /** False until a payment provider is wired up: buy buttons say "Coming soon". */
    val purchasesEnabled: Boolean = false,
    val packs: List<PricingPack> = listOf(PricingPack("pack_1", 1, 1.0), PricingPack("pack_10", 10, 7.5)),
    val monthly: PricingPlan = PricingPlan("monthly", 15.0, 35, 30),
)

/**
 * Premium extras this deployment offers; absent on older servers (all off). [history]: GET /api/v1/me/history;
 * [analytics]: usage events (POST /api/v1/events).
 */
@Serializable
data class Features(
    val cases: Boolean = false,
    val evidence: Boolean = false,
    val history: Boolean = false,
    val analytics: Boolean = false,
    val push: Boolean = false,
)

/** GET /api/v1/me/jobs/{privateId}. */
@Serializable
data class PushJob(val verdictId: String, val status: String = "")

/** GET /api/v1/config, the parts the app reads. */
@Serializable
data class ServerConfig(
    val signIn: SignInProviders = SignInProviders(),
    val pricing: PricingInfo = PricingInfo(),
    val features: Features = Features(),
) {
    /** At least one sign-in method this app can use (signInOffered: the dev login is web only). */
    val signInOffered: Boolean get() = signIn.appleWeb || signIn.google || signIn.emailCode

    /** A password needs the emailed code to make the account first. */
    val passwordSignIn: Boolean get() = signIn.password && signIn.emailCode
}

@Serializable
data class Viewer(
    val id: String,
    val email: String,
    val name: String = "",
    val image: String? = null,
)

@Serializable
data class SubscriptionView(
    val source: String = "",
    val productId: String = "",
    val periodStart: String = "",
    val periodEnd: String = "",
    val willRenew: Boolean = false,
    val used: Int = 0,
    val cap: Int = 0,
)

@Serializable
data class Entitlement(
    val canUsePremium: Boolean = false,
    val blockedReason: String? = null,
    val credits: Int = 0,
    val subscription: SubscriptionView? = null,
    val resetsAt: String? = null,
) {
    /** The web's planOf: a subscription or any credits make the plan Premium. */
    val isPremium: Boolean get() = subscription != null || credits > 0
}

/**
 * `age` of GET /api/v1/me and the answer of POST /api/v1/me/age. [needsDob] alone
 * decides whether the date step shows; an old server sends neither [teen] nor it.
 */
@Serializable
data class AgeStatus(
    val confirmed: Boolean = false,
    val blocked: Boolean = false,
    val teen: Boolean = false,
    val needsDob: Boolean = false,
    /** Brazil under 18: the account is refused. */
    val restricted: Boolean = false,
    /** "pending", "declined" or "revoked" while a parent has to say yes; null otherwise. */
    val parent: String? = null,
)

/** GET /api/v1/me/parent. The address is never sent, only [emailHint]. */
@Serializable
data class ParentView(
    val status: String = "none",
    val sent: Boolean = false,
    val emailHint: String? = null,
    val expiresAt: String? = null,
    val expired: Boolean = false,
    val resendsLeft: Int = 0,
    val changesLeft: Int = 0,
    val resendAt: String? = null,
    val deleteAt: String? = null,
)

/** GET /api/v1/me/age: the request IP's guess for the date step's questions. */
@Serializable
data class AgeHint(val country: String? = null, val quebec: Boolean? = null)

/**
 * GET /api/v1/me. Both null when the request carried no valid session; [age]
 * null from a server without the age check, [hasPassword] from one without passwords.
 * [needsPassword] is false when missing.
 */
@Serializable
data class MeResponse(
    val user: Viewer? = null,
    val entitlement: Entitlement? = null,
    val age: AgeStatus? = null,
    val hasPassword: Boolean? = null,
    val needsPassword: Boolean = false,
)

/** The answer of POST /api/v1/me/purchases/sync: how many plans were added, and the balance after. */
@Serializable
data class PurchaseSyncResponse(val synced: Int = 0, val entitlement: Entitlement? = null)

/** The `{token, user}` body of a successful Better Auth sign-in. */
@Serializable
data class SessionGrant(
    val token: String,
    val user: GrantUser? = null,
) {
    @Serializable
    data class GrantUser(val id: String = "", val email: String = "", val name: String? = null)
}

/** Where an address goes next on the sign-in screen (POST /api/v1/auth/lookup). */
@Serializable
enum class EmailMethod {
    @SerialName("password") PASSWORD,
    @SerialName("code") CODE,
    @SerialName("new") NEW,
}

@Serializable
data class EmailLookup(val method: EmailMethod)
