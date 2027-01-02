package com.govcareer.app.data

data class EligibilityCheck(
    val status: String, // "ELIGIBLE" | "CHECK_NOTICE" | "NOT_ELIGIBLE"
    val summary: String,
    val checks: List<String>,
)

/**
 * On-device deterministic eligibility pre-checker (mirrors website rules).
 */
object EligibilityEvaluator {
    fun evaluate(userQualifications: List<String>, userState: String, opp: Opportunity): EligibilityCheck {
        val checks = mutableListOf<String>()
        var matchedQual = false
        var missingInfo = false

        val reqQuals = opp.qualifications.filter { it.isNotBlank() }
        if (reqQuals.isEmpty() || reqQuals.any { it.contains("Any", ignoreCase = true) || it.contains("Check", ignoreCase = true) }) {
            checks.add("Qualification: Open or verify exact trade/degree in official PDF.")
            missingInfo = true
        } else if (userQualifications.isEmpty()) {
            checks.add("Qualification: Add your education in Profile to verify against ${reqQuals.joinToString(", ")}.")
            missingInfo = true
        } else {
            matchedQual = reqQuals.any { rq ->
                userQualifications.any { uq ->
                    rq.contains(uq, ignoreCase = true) || uq.contains(rq, ignoreCase = true)
                }
            }
            checks.add(
                if (matchedQual) "Qualification: Matches required (${reqQuals.joinToString(", ")})."
                else "Qualification: Requires ${reqQuals.joinToString(" / ")}."
            )
        }

        val stateOk = opp.states.isEmpty() ||
            opp.states.any { it.equals("All India", ignoreCase = true) } ||
            userState.isBlank() ||
            userState.equals("All India", ignoreCase = true) ||
            opp.states.any { it.equals(userState, ignoreCase = true) }
        checks.add(
            if (stateOk) "Domicile / Location: Open to $userState."
            else "Domicile / Location: Listed for ${opp.states.joinToString(", ")}."
        )

        val finalStatus = when {
            userQualifications.isEmpty() || missingInfo -> "CHECK_NOTICE"
            matchedQual && stateOk -> "ELIGIBLE"
            else -> "NOT_ELIGIBLE"
        }
        val summary = when (finalStatus) {
            "ELIGIBLE" -> "You appear eligible based on your saved profile. Confirm age & physical standards on the official notice."
            "CHECK_NOTICE" -> "Verify full eligibility details directly in the official notification."
            else -> "Your saved profile may not meet every listed criterion."
        }
        return EligibilityCheck(finalStatus, summary, checks)
    }
}
