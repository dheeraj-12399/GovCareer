package in.govcareer.app.data

import in.govcareer.app.model.EligibilityResult
import in.govcareer.app.model.Opportunity
import in.govcareer.app.model.UserProfile

/**
 * Deterministic eligibility evaluator mirroring /src/lib/eligibilityEngine.ts.
 * Always advises users to confirm final criteria on the official notification PDF.
 */
object EligibilityEngine {
    fun evaluate(profile: UserProfile, opp: Opportunity): EligibilityResult {
        val checks = mutableListOf<String>()
        var hasFail = false
        var hasMissing = false

        // 1. Qualifications (OR match across stated opportunity qualifications)
        if (opp.qualifications.isNotEmpty()) {
            if (profile.qualifications.isEmpty()) {
                hasMissing = true
                checks += "Education: Add your qualifications in Profile to verify match."
            } else {
                val lowerUser = profile.qualifications.map { it.lowercase() }
                val matched = opp.qualifications.any { req ->
                    lowerUser.any { u -> u.contains(req.lowercase()) || req.lowercase().contains(u) }
                }
                if (matched) {
                    checks += "Education: Match found with ${opp.qualifications.joinToString(" / ")}."
                } else {
                    hasFail = true
                    checks += "Education: Requires ${opp.qualifications.joinToString(" / ")}."
                }
            }
        } else {
            checks += "Education: Not restricted in summary — confirm official notification."
        }

        // 2. State / Domicile check
        if (opp.states.isNotEmpty() && opp.states.none { it.equals("All India", ignoreCase = true) }) {
            if (profile.state.isBlank() || profile.state == "All India") {
                hasMissing = true
                checks += "Location: Set your domicile/state to confirm eligibility for ${opp.states.joinToString(", ")}."
            } else if (opp.states.any { it.equals(profile.state, ignoreCase = true) }) {
                checks += "Location: Eligible (${profile.state} matches)."
            } else {
                hasMissing = true
                checks += "Location: Opportunity lists ${opp.states.joinToString(", ")}; verify open-category rules."
            }
        } else {
            checks += "Location: Open All India."
        }

        val status = when {
            hasFail -> "not_eligible"
            hasMissing -> "needs_verification"
            else -> "eligible"
        }
        val summary = when (status) {
            "eligible" -> "Preliminary match based on your profile. Confirm full terms on the official portal."
            "not_eligible" -> "One or more listed qualification requirements do not match your profile."
            else -> "Some criteria require verification against the official notification."
        }
        return EligibilityResult(status, summary, checks)
    }
}
