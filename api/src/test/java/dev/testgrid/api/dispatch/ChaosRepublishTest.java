package dev.testgrid.api.dispatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.testgrid.api.chaos.ChaosApi;
import dev.testgrid.api.chaos.ChaosService;
import dev.testgrid.api.domain.Engine;
import dev.testgrid.api.problem.ApiProblemException;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

/**
 * PRD-10 T1, the D3 hook against a real RabbitMQ: the target's dispatch message is sent again byte
 * for byte, so the copies are the duplicates at-least-once delivery can produce, and the outbox row
 * is left alone.
 */
@TestPropertySource(properties = "testgrid.chaos.mode=enabled")
class ChaosRepublishTest extends DispatchTestBase {

  @Autowired ChaosService chaos;
  @Autowired RabbitTemplate rabbit;

  @Test
  void sendsTheSameMessageAgainUnchanged() {
    UUID runId = createRun(Engine.CHROMIUM);
    UUID targetId = targetOf(runId);
    dispatcher.dispatchOnce();
    assertThat(publisher.publishBatch().published()).isEqualTo(1);
    Message original = rabbit.receive("tg.targets.chromium", 5000);
    assertThat(original).isNotNull();

    var sent = chaos.republish(new ChaosApi.RepublishRequest(targetId, 3));

    assertThat(sent.confirmed()).isEqualTo(3);
    assertThat(sent.dispatchGeneration()).isEqualTo(1);
    assertThat(sent.messageId()).isEqualTo(original.getMessageProperties().getMessageId());
    for (int i = 0; i < 3; i++) {
      Message copy = rabbit.receive("tg.targets.chromium", 5000);
      assertThat(copy).as("copy " + (i + 1)).isNotNull();
      assertThat(copy.getBody()).isEqualTo(original.getBody());
      assertThat(copy.getMessageProperties().getMessageId()).isEqualTo(sent.messageId());
    }
    assertThat(rabbit.receive("tg.targets.chromium", 200)).isNull();
    assertThat(count("SELECT publish_attempts FROM outbox_events")).isEqualTo(1);
  }

  @Test
  void aTargetWithoutAPublishedMessageIs404() {
    UUID targetId = targetOf(createRun(Engine.FIREFOX));
    assertThatThrownBy(() -> chaos.republish(new ChaosApi.RepublishRequest(targetId, 1)))
        .isInstanceOf(ApiProblemException.class)
        .hasMessageContaining("no published dispatch message");
  }
}
