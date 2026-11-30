package app.iris.feature.composer

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Looper
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.Executor
import kotlin.coroutines.resume

/**
 * Adds a location to the status ONLY when the user taps "Add location". Nothing is read in the background
 * and nothing is stored except the 7-char geohash (~150 m) inside the status the user chooses to send.
 *
 * Uses the platform LocationManager (GPS works without a network; network/fused when present). If the
 * location permission is not declared in this build's manifest, [LocationAdder.request] reports NOT_DECLARED.
 */
sealed interface LocationOutcome {
    data class Added(val location: AddedLocation) : LocationOutcome
    data object NotDeclared : LocationOutcome
    data object Denied : LocationOutcome
    data object ProvidersOff : LocationOutcome
    data object Timeout : LocationOutcome
    data object Failed : LocationOutcome
}

@Stable
class LocationAdder internal constructor() {
    var busy by mutableStateOf(false)
        internal set
    internal var requestImpl: () -> Unit = {}
    fun request() = requestImpl()
}

@Composable
fun rememberLocationAdder(onOutcome: (LocationOutcome) -> Unit): LocationAdder {
    val context = LocalContext.current
    val adder = remember { LocationAdder() }
    val scope = rememberCoroutineScope()
    val callback by rememberUpdatedState(onOutcome)

    fun fetch() {
        adder.busy = true
        scope.launch {
            val outcome = try {
                currentLocation(context.applicationContext)
            } catch (e: CancellationException) {
                throw e
            } catch (t: Throwable) {
                Log.w(TAG, "Location failed", t)
                LocationOutcome.Failed
            }
            adder.busy = false
            callback(outcome)
        }
    }

    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { res ->
        if (res.values.any { it }) fetch() else callback(LocationOutcome.Denied)
    }

    adder.requestImpl = request@{
        if (adder.busy) return@request
        val declared = declaredLocationPermissions(context)
        if (declared.isEmpty()) {
            callback(LocationOutcome.NotDeclared)
            return@request
        }
        val granted = declared.any {
            ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
        }
        if (granted) fetch() else permission.launch(declared.toTypedArray())
    }
    return adder
}

private const val TAG = "IrisLocation"
private const val TIMEOUT_MS = 30_000L
/** A last-known fix younger than this is good enough. */
private const val MAX_AGE_MS = 2 * 60_000L

private fun declaredLocationPermissions(context: Context): List<String> = try {
    val info = if (Build.VERSION.SDK_INT >= 33) {
        context.packageManager.getPackageInfo(
            context.packageName,
            PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()),
        )
    } else {
        @Suppress("DEPRECATION")
        context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
    }
    val requested = info.requestedPermissions?.toSet().orEmpty()
    listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .filter { it in requested }
} catch (_: Throwable) {
    emptyList()
}

@SuppressLint("MissingPermission") // checked by the caller right before
private suspend fun currentLocation(context: Context): LocationOutcome {
    val lm = context.getSystemService(LocationManager::class.java) ?: return LocationOutcome.Failed
    val providers = buildList {
        if (Build.VERSION.SDK_INT >= 31) add(LocationManager.FUSED_PROVIDER)
        add(LocationManager.GPS_PROVIDER)
        add(LocationManager.NETWORK_PROVIDER)
    }.filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
    if (providers.isEmpty()) return LocationOutcome.ProvidersOff

    val now = System.currentTimeMillis()
    val recent = providers
        .mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
        .filter { now - it.time <= MAX_AGE_MS }
        .minByOrNull { if (it.hasAccuracy()) it.accuracy else Float.MAX_VALUE }

    val fix = recent ?: withTimeoutOrNull(TIMEOUT_MS) { singleFix(context, lm, providers.first()) }
        ?: return LocationOutcome.Timeout
    val hash = CoreBridge.geohash(fix.latitude, fix.longitude) ?: return LocationOutcome.Failed
    return LocationOutcome.Added(AddedLocation(hash, if (fix.hasAccuracy()) fix.accuracy else null))
}

@SuppressLint("MissingPermission")
private suspend fun singleFix(context: Context, lm: LocationManager, provider: String): Location? =
    suspendCancellableCoroutine { cont ->
        val executor: Executor = ContextCompat.getMainExecutor(context)
        if (Build.VERSION.SDK_INT >= 30) {
            val signal = CancellationSignal()
            cont.invokeOnCancellation { signal.cancel() }
            try {
                lm.getCurrentLocation(provider, signal, executor) { loc -> if (cont.isActive) cont.resume(loc) }
            } catch (t: Throwable) {
                if (cont.isActive) cont.resume(null)
            }
        } else {
            val listener = object : LocationListener {
                override fun onLocationChanged(location: Location) {
                    lm.removeUpdates(this)
                    if (cont.isActive) cont.resume(location)
                }

                @Deprecated("Deprecated in Java")
                override fun onStatusChanged(provider: String?, status: Int, extras: android.os.Bundle?) = Unit
                override fun onProviderEnabled(provider: String) = Unit
                override fun onProviderDisabled(provider: String) = Unit
            }
            cont.invokeOnCancellation { runCatching { lm.removeUpdates(listener) } }
            try {
                lm.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper())
            } catch (t: Throwable) {
                if (cont.isActive) cont.resume(null)
            }
        }
    }
