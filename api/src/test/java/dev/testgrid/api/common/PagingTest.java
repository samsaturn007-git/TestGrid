package dev.testgrid.api.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class PagingTest {

  @Test
  void fetchesOneRowMoreThanThePage() {
    assertThat(Paging.lookahead(1, 100)).isEqualTo(2);
    assertThat(Paging.lookahead(100, 100)).isEqualTo(101);
  }

  @Test
  void refusesASizeOutsideItsBoundsInsteadOfOverflowing() {
    assertThatThrownBy(() -> Paging.lookahead(0, 100)).isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> Paging.lookahead(101, 100))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> Paging.lookahead(Integer.MAX_VALUE, 100))
        .isInstanceOf(IllegalArgumentException.class);
  }
}
