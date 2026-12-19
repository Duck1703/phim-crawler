package tech.duckaito.phim.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import tech.duckaito.phim.data.Api
import tech.duckaito.phim.data.Movie

@Composable
fun SearchScreen(
    api: Api,
    query: String,
    onMovie: (Movie) -> Unit,
    onBack: () -> Unit,
) {
    var items by remember { mutableStateOf<List<Movie>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(query, reload) {
        loading = true
        error = null
        try {
            items = api.search(query)
        } catch (e: Exception) {
            error = e.message ?: "Không tìm được"
        } finally {
            loading = false
        }
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(Bg)
            .systemBarsPadding(),
    ) {
        AppTopBar(title = "Tìm: $query", onBack = onBack)

        when {
            loading -> GridSkeleton(Modifier.weight(1f))
            error != null -> ErrorBox(error.orEmpty(), { reload++ }, Modifier.weight(1f))
            items.isEmpty() -> ErrorBox(
                "Không tìm thấy phim nào. Thử tên khác ngắn hơn.",
                null,
                Modifier.weight(1f),
            )
            else -> MovieGrid(movies = items, onMovie = onMovie, modifier = Modifier.weight(1f))
        }
    }
}
