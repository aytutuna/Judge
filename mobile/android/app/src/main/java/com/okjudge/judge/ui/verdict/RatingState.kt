package com.okjudge.judge.ui.verdict

import com.okjudge.judge.core.api.ApiResult
import com.okjudge.judge.core.api.JudgeApi
import com.okjudge.judge.core.display.UiError
import com.okjudge.judge.core.model.Rating
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** "Fair verdict?" for the verdict on screen: the viewer's answer and whether they may give one. */
class RatingState(private val api: JudgeApi, private val scope: CoroutineScope) {
    private val _rating = MutableStateFlow<Rating?>(null)
    val rating: StateFlow<Rating?> = _rating

    private val _canRate = MutableStateFlow(false)
    val canRate: StateFlow<Boolean> = _canRate

    private var id: String? = null

    /** Counts taps, so a read that started before one cannot overwrite it. */
    private var taps = 0

    fun load(rulingId: String) {
        if (id != rulingId) {
            _rating.value = null
            _canRate.value = false
        }
        id = rulingId
        val tapsAtStart = taps
        scope.launch {
            val res = api.rating(rulingId)
            if (id != rulingId) return@launch
            if (res is ApiResult.Ok) {
                if (taps == tapsAtStart) _rating.value = res.value.rating
                _canRate.value = res.value.canRate
            } else {
                _canRate.value = false
            }
        }
    }

    /** A tap on the chosen thumb clears it. Shown at once, put back if the server refuses. */
    fun rate(tapped: Rating) {
        val rulingId = id ?: return
        val before = _rating.value
        val next = if (before == tapped) null else tapped
        taps++
        _rating.value = next
        scope.launch {
            val res = api.setRating(rulingId, next)
            if (res !is ApiResult.Err || id != rulingId) return@launch
            if ((res.error as? UiError.Api)?.code == "not_party") {
                _canRate.value = false
                _rating.value = null
            } else if (_rating.value == next) {
                _rating.value = before
            }
        }
    }
}
