package app.iris.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.Campaign
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import app.iris.LocalAppContainer
import app.iris.R
import app.iris.feature.board.BoardScreen
import app.iris.feature.composer.ComposerScreen
import app.iris.feature.digest.DigestScreen
import app.iris.feature.guide.GuideScreen
import app.iris.feature.prepare.PrepareScreen
import app.iris.feature.settings.SettingsScreen

/** Top-level destinations, in bottom-bar order. */
enum class IrisDestination(val route: String, @StringRes val label: Int, val icon: ImageVector) {
    COMPOSE("compose", R.string.nav_compose, Icons.Filled.Edit),
    BOARD("board", R.string.nav_board, Icons.Filled.Groups),
    GUIDE("guide", R.string.nav_guide, Icons.AutoMirrored.Filled.MenuBook),
    PREPARE("prepare", R.string.nav_prepare, Icons.Filled.Checklist),
    SETTINGS("settings", R.string.nav_settings, Icons.Filled.Settings),
}

/** Secondary routes reached from the top app bar (not in the bottom bar). */
object IrisRoutes {
    /** Announcement digest + translation. Shown only when Remote Config `feature_digest` is on. */
    const val DIGEST = "digest"
}

/** Navigates to a top-level destination keeping one copy of each tab. Feature screens may call this. */
fun NavHostController.navigateTop(destination: IrisDestination) {
    navigate(destination.route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

@Composable
fun IrisRoot() {
    val navController = rememberNavController()
    val container = LocalAppContainer.current
    val sharedText by container.sharedText.collectAsStateWithLifecycle()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route
    val config by container.remoteConfig.config.collectAsStateWithLifecycle()
    val digestOn = config.featureDigest
    val onDigest = currentRoute == IrisRoutes.DIGEST

    // Leave the digest screen if Remote Config turns the feature off while it is open.
    LaunchedEffect(digestOn, onDigest) {
        if (!digestOn && onDigest) navController.popBackStack()
    }

    // A forwarded SMS / shared text goes to the family board, which consumes container.sharedText.
    LaunchedEffect(sharedText) {
        if (sharedText != null) navController.navigateTop(IrisDestination.BOARD)
    }

    Scaffold(
        topBar = {
            Column {
                CenterAlignedTopAppBar(
                    title = { Text(stringResource(R.string.app_name), style = MaterialTheme.typography.titleLarge) },
                    navigationIcon = {
                        if (onDigest) {
                            IconButton(onClick = { navController.popBackStack() }) {
                                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.digest_back_cd))
                            }
                        }
                    },
                    actions = {
                        if (digestOn && !onDigest) {
                            IconButton(onClick = { navController.navigate(IrisRoutes.DIGEST) { launchSingleTop = true } }) {
                                Icon(Icons.Filled.Campaign, contentDescription = stringResource(R.string.digest_nav_cd))
                            }
                        }
                        Call112Button(compact = true, modifier = Modifier.padding(end = 8.dp))
                    },
                    colors = TopAppBarDefaults.centerAlignedTopAppBarColors(
                        containerColor = MaterialTheme.colorScheme.background,
                    ),
                )
                OfflineBanner()
            }
        },
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
                IrisDestination.entries.forEach { dest ->
                    NavigationBarItem(
                        selected = currentRoute == dest.route,
                        onClick = { navController.navigateTop(dest) },
                        icon = { Icon(dest.icon, contentDescription = null) },
                        label = { Text(stringResource(dest.label)) },
                    )
                }
            }
        },
    ) { padding ->
        NavHost(
            navController = navController,
            startDestination = IrisDestination.COMPOSE.route,
            modifier = Modifier.padding(padding),
        ) {
            composable(IrisDestination.COMPOSE.route) { ComposerScreen() }
            composable(IrisDestination.BOARD.route) { BoardScreen() }
            composable(IrisDestination.GUIDE.route) { GuideScreen() }
            composable(IrisDestination.PREPARE.route) { PrepareScreen() }
            composable(IrisDestination.SETTINGS.route) { SettingsScreen() }
            composable(IrisRoutes.DIGEST) { if (digestOn) DigestScreen() }
        }
    }
}
