// case_ids: ST-015, ST-017, ST-027
package com.migao.admin.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.migao.admin.dto.print.PrintStationDtos.PairRequest;
import com.migao.admin.dto.print.PrintStationDtos.PairResponse;
import com.migao.admin.dto.print.PrintStationDtos.PrinterInfo;
import com.migao.admin.dto.print.PrintStationDtos.PrintDefault;
import com.migao.admin.dto.print.PrintStationDtos.PrintStationView;
import com.migao.admin.dto.print.PrintStationDtos.SavePrintDefaultsRequest;
import com.migao.admin.entity.PrintStation;
import com.migao.admin.service.PrintStationChannel;
import com.migao.admin.service.PrintStationJobService;
import com.migao.admin.service.PrintStationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 打印站面端点判据（issue #9871）：配对码换 token；设备 token 认证；SSE 长连接注册。
 */
@DisplayName("PrintStationAgentController 打印站面（issue #9871）")
class PrintStationAgentControllerTest extends BaseControllerTest {

    private PrintStationService service;
    private PrintStationJobService jobService;
    private PrintStationChannel channel;
    private PrintStationAgentController controller;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        super.baseSetUp();
        service = mock(PrintStationService.class);
        jobService = mock(PrintStationJobService.class);
        channel = mock(PrintStationChannel.class);
        controller = new PrintStationAgentController(service, jobService, channel, new ObjectMapper());
        mockMvc = buildMockMvc(controller);
    }

    @Test
    void pair_returnsStationIdAndToken() throws Exception {
        when(service.pair(any())).thenReturn(new PairResponse(99L, "device-token"));

        mockMvc.perform(post("/api/print-stations/pair")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"ABC234\",\"name\":\"客服6电脑\",\"platform\":\"windows\",\"version\":\"1.0.0\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.stationId").value(99))
                .andExpect(jsonPath("$.data.token").value("device-token"));

        verify(service).pair(new PairRequest("ABC234", "客服6电脑", "windows", "1.0.0"));
    }

    @Test
    void reportPrinters_authenticatesByHeaderToken() throws Exception {
        PrintStation station = PrintStation.builder().id(5L).tenantId(7L).build();
        when(service.authenticate("tok")).thenReturn(station);
        when(service.reportPrinters(eq(station), any())).thenReturn(new PrintStationView(
                5L, "客服6电脑", "windows", "1.0.0",
                List.of(new PrinterInfo("HP LaserJet Pro MFP M126a", true)),
                true, OffsetDateTime.now(), OffsetDateTime.now()));

        mockMvc.perform(put("/api/print-stations/agent/printers")
                        .header("X-Print-Station-Token", "tok")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"printers\":[{\"name\":\"HP LaserJet Pro MFP M126a\",\"isDefault\":true}],\"version\":\"1.0.0\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.printers[0].name").value("HP LaserJet Pro MFP M126a"))
                .andExpect(jsonPath("$.data.online").value(true));

        verify(service).authenticate("tok");
    }

    @Test
    void reportPrinters_invalidToken_returns401() throws Exception {
        when(service.authenticate("bad")).thenReturn(null);

        mockMvc.perform(put("/api/print-stations/agent/printers")
                        .header("X-Print-Station-Token", "bad")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"printers\":[]}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("PRINT_STATION_UNAUTHORIZED"));
    }

    @Test
    void defaults_authenticatesByDeviceTokenAndReturnsOwnMapping() throws Exception {
        PrintStation station = PrintStation.builder().id(5L).tenantId(7L).build();
        when(service.authenticate("tok")).thenReturn(station);
        when(service.defaultsForStation(station))
                .thenReturn(List.of(new PrintDefault("sales", "a4", "HP LaserJet")));

        mockMvc.perform(get("/api/print-stations/agent/defaults")
                        .header("X-Print-Station-Token", "tok"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].docTarget").value("sales"))
                .andExpect(jsonPath("$.data[0].mediaId").value("a4"))
                .andExpect(jsonPath("$.data[0].printerName").value("HP LaserJet"));

        verify(service).authenticate("tok");
        verify(service).defaultsForStation(station);
    }

    @Test
    void saveDefaults_authenticatesAndPersistsWholeMapping() throws Exception {
        PrintStation station = PrintStation.builder().id(5L).tenantId(7L).build();
        when(service.authenticate("tok")).thenReturn(station);
        List<PrintDefault> saved = List.of(new PrintDefault("labels", "label-50x140", "TSC"));
        when(service.saveDefaults(eq(station), any(SavePrintDefaultsRequest.class))).thenReturn(saved);

        mockMvc.perform(put("/api/print-stations/agent/defaults")
                        .header("X-Print-Station-Token", "tok")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"defaults\":[{\"docTarget\":\"labels\",\"mediaId\":\"label-50x140\",\"printerName\":\"TSC\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].docTarget").value("labels"))
                .andExpect(jsonPath("$.data[0].printerName").value("TSC"));

        verify(service).saveDefaults(eq(station), eq(new SavePrintDefaultsRequest(
                List.of(new PrintDefault("labels", "label-50x140", "TSC")))));
    }

    @Test
    void defaults_invalidToken_returns401() throws Exception {
        when(service.authenticate("bad")).thenReturn(null);

        mockMvc.perform(get("/api/print-stations/agent/defaults")
                        .header("X-Print-Station-Token", "bad"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("PRINT_STATION_UNAUTHORIZED"));
    }

    @Test
    void stream_registersConnectionAndTouchesStation() {
        PrintStation station = PrintStation.builder().id(5L).tenantId(7L).build();
        when(service.authenticate("tok")).thenReturn(station);

        SseEmitter emitter = controller.stream("tok");

        assertThat(emitter).isNotNull();
        verify(channel).register(eq(5L), any());
        verify(service).touch(7L, 5L);
    }

    @Test
    void stream_invalidToken_returns401() {
        when(service.authenticate("bad")).thenReturn(null);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> controller.stream("bad"))
                .isInstanceOf(com.migao.admin.exception.BusinessException.class)
                .extracting(e -> ((com.migao.admin.exception.BusinessException) e).getCode())
                .isEqualTo("PRINT_STATION_UNAUTHORIZED");

        verify(channel, org.mockito.Mockito.never()).register(any(), any());
    }
}
