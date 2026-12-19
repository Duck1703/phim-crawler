package tech.duckaito.phim.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tech.duckaito.phim.data.Api
import tech.duckaito.phim.data.Movie

@Composable
fun BrowseScreen(
    api: Api,
    preset: BrowsePreset,
    onMovie: (Movie) -> Unit,
    onBack: () -> Unit,
) {
    var page by remember { mutableIntStateOf(1) }
    var items by remember { mutableStateOf<List<Movie>>(emptyList()) }
    var hasMore by remember { mutableStateOf(true) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(page, reload) {
        loading = true
        error = null
        try {
            val data = api.list(preset.type, page, preset.genre, preset.region)
            items = if (page == 1) {
                data.items.distinctBy { it.url.ifBlank { it.title } }
            } else {
                (items + data.items).distinctBy { it.url.ifBlank { it.title } }
            }
            hasMore = data.hasMore
        } catch (e: Exception) {
            error = e.message ?: "Không tải được danh sách"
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
        AppTopBar(title = preset.label, onBack = onBack)

        when {
            items.isEmpty() && loading -> GridSkeleton(Modifier.weight(1f))

            items.isEmpty() && error != null -> ErrorBox(
                message = error.orEmpty(),
                onRetry = {
                    page = 1
                    reload++
                },
                modifier = Modifier.weight(1f),
            )

            items.isEmpty() -> ErrorBox(
                message = "Không có phim nào.",
                onRetry = null,
                modifier = Modifier.weight(1f),
            )

            else -> MovieGrid(
                movies = items,
                onMovie = onMovie,
                modifier = Modifier.weight(1f),
                onLoadMore = {
                    if (!loading && hasMore && error == null) page++
                },
                footer = {
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .padding(vertical = 16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        when {
                            loading -> Row(verticalAlignment = Alignment.CenterVertically) {
                                CircularProgressIndicator(
                                    color = Gold,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.width(8.dp))
                                Text("Đang tải thêm…", color = TextMuted, fontSize = 12.sp)
                            }

                            error != null -> Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(error.orEmpty(), color = Danger, fontSize = 12.sp)
                                ActionButton(
                                    text = "Thử lại",
                                    onClick = { reload++ },
                                    primary = false,
                                    height = 40.dp,
                                    compact = true,
                                )
                            }

                            hasMore -> ActionButton(
                                text = "Tải thêm",
                                onClick = { page++ },
                                primary = false,
                                height = 44.dp,
                                compact = true,
                            )

                            else -> Text("Đã hết danh sách", color = TextMuted, fontSize = 12.sp)
                        }
                    }
                },
            )
        }
    }
}
