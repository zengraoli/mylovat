from app.sizes import MAX_COUNT, RATIO_SIZES, fit_size, placeholder_size, size_for_ratio


def test_ratio_table_matches_verified_sizes():
    assert size_for_ratio("1:1") == "1024x1024"
    assert size_for_ratio("3:2") == "1536x1024"
    assert size_for_ratio("2:3") == "1024x1536"
    assert size_for_ratio("4:3") == "1536x1152"
    assert size_for_ratio("3:4") == "1152x1536"
    assert size_for_ratio("16:9") == "1792x1008"
    assert size_for_ratio("9:16") == "1008x1792"
    assert size_for_ratio("auto") == "auto"
    assert len(RATIO_SIZES) == 7


def test_auto_placeholder_is_square():
    assert placeholder_size("auto") == (1024, 1024)
    assert placeholder_size("16:9") == (1792, 1008)


def test_invalid_ratio():
    try:
        size_for_ratio("5:5")
        assert False
    except ValueError:
        pass


def test_fit_size_divisible_by_16():
    w, h = fit_size(1000, 700)
    assert w % 16 == 0 and h % 16 == 0


def test_fit_size_max_edge():
    w, h = fit_size(8000, 1000)
    assert max(w, h) <= 3840
    assert w % 16 == 0 and h % 16 == 0


def test_fit_size_min_pixels():
    w, h = fit_size(100, 100)
    assert w * h >= 768 * 768
    assert w % 16 == 0 and h % 16 == 0


def test_fit_size_max_pixels():
    w, h = fit_size(3800, 3800)
    assert w * h <= 2880 * 2880 + 2880 * 32  # 允许取整误差
    assert max(w, h) <= 3840


def test_fit_size_keeps_valid():
    assert fit_size(1024, 1024) == (1024, 1024)


def test_max_count():
    assert MAX_COUNT == 4
